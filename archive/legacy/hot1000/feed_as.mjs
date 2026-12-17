#!/usr/bin/env node
/**
 * feed_as.mjs — 通过 AppleScript 驱动「用户已登录的 Chrome 窗口」采集知乎信息流。
 * 不依赖 --remote-debugging-port（Chrome 136+ 默认 profile 禁用），完全复用窗口内 Cookie。
 * 用法: node scripts/feed_as.mjs [TARGET=100] [THRESHOLD=1000]
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { runJS, osa } from './as.mjs'

const ROOT = dirname(dirname(new URL(import.meta.url).pathname))
const TARGET_N = parseInt(process.argv[2] || '100', 10)
const THRESHOLD = parseInt(process.argv[3] || '1000', 10)
mkdirSync(join(ROOT, 'links'), { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function tabList() {
  const out = await osa(`tell application "Google Chrome" to tell front window
set s to ""
repeat with i from 1 to count of tabs
set s to s & i & "\\t" & (URL of tab i) & "\\n"
end repeat
set s to s & "ACTIVE\\t" & (active tab index)
return s
end tell`)
  const rows = out.split('\n').filter(Boolean)
  const active = rows.find((r) => r.startsWith('ACTIVE'))
  return { tabs: rows.filter((r) => !r.startsWith('ACTIVE')).map((r) => { const [i, ...u] = r.split('\t'); return { i: Number(i), url: u.join('\t') } }), active: active ? Number(active.split('\t')[1]) : 0 }
}

async function ensureZhihuTab() {
  const { tabs } = await tabList()
  const hit = tabs.find((t) => /zhihu\.com/.test(t.url))
  if (hit) {
    await osa(`tell application "Google Chrome" to set active tab index of front window to ${hit.i}`)
    console.log('复用已有知乎 tab #' + hit.i)
    return hit.i
  }
  await osa(`tell application "Google Chrome" to tell front window
make new tab at end of tabs with properties {URL:"https://www.zhihu.com/"}
set active tab index to count of tabs
return active tab index`).then((r) => console.log('新建知乎 tab #' + r))
  return null
}

/** AppleScript 不能 await Promise → 用全局变量 + 轮询 */
async function jsAsync(js, poll = "window.__v", { tries = 40, gap = 500 } = {}) {
  await runJS(`window.__v = 'PENDING'; try { ${js} } catch(e) { window.__v = 'ERR:' + e }`)
  for (let i = 0; i < tries; i++) {
    await sleep(gap)
    const v = await runJS(poll)
    if (v && v !== 'PENDING') return v
  }
  return 'TIMEOUT'
}

const HOOK = `(function(){
  if (window.__h) return 'already';
  window.__h = []; window.__seen = {}; window.__rounds = 0; window.__raw = 0; window.__done = false;
  var TH = ${THRESHOLD};
  function ec(s){ return String(s==null?'':s).replace(/<[^>]+>/g,'').trim() }
  function push(u, txt){
    try {
      if (!/\\/api\\/v4\\//.test(u)) return;
      window.__raw++;
      var j = JSON.parse(txt);
      var arr = Array.isArray(j.data) ? j.data : (Array.isArray(j) ? j : []);
      for (var n = 0; n < arr.length; n++) {
        var it = arr[n], tg = it.target || it.object || it;
        if (!tg || !tg.id) continue;
        var ty = tg.type;
        if (ty !== 'answer' && ty !== 'article') continue;
        var v = Number(tg.voteup_count || tg.voteupCount || 0);
        if (!(v > TH)) continue;
        var title = ec(tg.title || (tg.question && tg.question.title) || '');
        if (!title) continue;
        var k = ty + ':' + tg.id;
        if (window.__seen[k]) continue;
        window.__seen[k] = 1;
        window.__h.push({ id: tg.id, type: ty, title: title, voteup: v,
          url: tg.url || (ty === 'answer' ? 'https://www.zhihu.com/question/' + ((tg.question||{}).id) + '/answer/' + tg.id : 'https://zhuanlan.zhihu.com/p/' + tg.id),
          author: (tg.author && tg.author.name) || '', created: tg.created_time || 0 });
      }
    } catch(e) {}
  }
  var of = window.fetch;
  window.fetch = function(){ var u = (typeof arguments[0] === 'string') ? arguments[0] : ((arguments[0] && arguments[0].url) || '');
    return of.apply(this, arguments).then(function(r){ try { r.clone().text().then(function(t){ push(u, t) }).catch(function(){}); } catch(e){} return r; }); };
  var oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(m, u){ this.__u = u; return oo.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function(){ var self = this;
    this.addEventListener('load', function(){ try { push(self.__u || '', self.responseText); } catch(e){} });
    return os.apply(this, arguments); };
  window.__ti = setInterval(function(){
    window.__rounds++;
    window.scrollBy(0, 1200 + Math.random() * 800);
    if (window.__h.length >= ${TARGET_N} || window.__rounds > 1200) { window.__done = true; clearInterval(window.__ti); }
  }, 1200);
  return 'hooked';
})()`

async function main() {
  await ensureZhihuTab()
  await sleep(3500)
  const st = await jsAsync(`fetch('https://www.zhihu.com/api/v4/me',{credentials:'include'}).then(r=>r.json()).then(j=>{window.__v = j && j.name ? ('LOGIN:' + j.name) : 'ANON'}).catch(e=>{window.__v='ERR'})`, 'window.__v', { tries: 30, gap: 600 })
  console.log('登录态:', st)
  if (!String(st).startsWith('LOGIN:')) { console.error('未登录，退出'); process.exit(3) }

  const hooked = await runJS(HOOK)
  console.log('注入:', hooked)

  const t0 = Date.now()
  let last = { n: 0 }
  for (let i = 0; i < 620; i++) {
    await sleep(3000)
    let s = '{}'
    try { s = await runJS('JSON.stringify({n:(window.__h||[]).length,r:(window.__rounds||0,d:!!window.__done,raw:(window.__raw||0),sy:window.scrollY})') } catch {}
    let o = {}; try { o = JSON.parse(s) } catch {}
    if (i % 5 === 0 || (o.n || 0) !== last.n) {
      console.log(`  ${((Date.now() - t0) / 1000).toFixed(0)}s  命中 ${o.n || 0}/${TARGET_N}  滚动轮次 ${o.r || 0}  接口响应 ${o.raw || 0}  scrollY=${o.sy || 0}${o.d ? ' [done]' : ''}`)
      last.n = o.n || 0
    }
    if ((o.n || 0) >= TARGET_N || o.d) break
  }

  const dump = await runJS('JSON.stringify(window.__h||[])')
  let list = []
  try { list = JSON.parse(dump) } catch { console.error('导出失败，长度', String(dump).length) }
  list.sort((a, b) => b.voteup - a.voteup)
  const picked = list.slice(0, TARGET_N)
  writeFileSync(join(ROOT, 'links/articles.json'), JSON.stringify(picked, null, 1))
  writeFileSync(join(ROOT, 'links/feed_all.json'), JSON.stringify(list, null, 1))
  const types = {}; picked.forEach((x) => { types[x.type] = (types[x.type] || 0) + 1 })
  console.log(`\n完成：命中(>${THRESHOLD}) ${list.length} 条 → 取 ${picked.length} 篇 ${JSON.stringify(types)}`)
  if (picked.length) console.log(`点赞区间: ${picked[picked.length - 1].voteup} ~ ${picked[0].voteup}`)
  await runJS('clearInterval(window.__ti); "stopped"').catch(() => {})
  process.exit(0)
}
main().catch((e) => { console.error('FATAL', e.message.slice(0, 300)); process.exit(1) })