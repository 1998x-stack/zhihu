#!/usr/bin/env node
/**
 * collect.mjs — AppleScript 通道采集知乎首页信息流（复用窗口登录态，无需 CDP 端口）
 * 关键修正：
 *  1) JS 定向注入到「知乎 tab」（execute tab N ... javascript），不受活动 tab 影响；
 *  2) 采集期间**必须把该 tab 激活**，否则隐藏 tab 被节流 → 懒加载不发请求（实测 raw=0）；
 *  3) 每次调用前重新解析 tab 序号（用户可能开关标签页导致序号漂移）。
 * 用法: node scripts/collect.mjs [TARGET=100] [THRESHOLD=1000]
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { execFile } from 'node:child_process'

const ROOT = dirname(dirname(new URL(import.meta.url).pathname))
const TARGET_N = parseInt(process.argv[2] || '100', 10)
const THRESHOLD = parseInt(process.argv[3] || '1000', 10)
mkdirSync(join(ROOT, 'links'), { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function osa(args, timeoutMs = 60000) {
  return new Promise((res, rej) => execFile('osascript', args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (e, so, se) => e ? rej(new Error(String(se || e.message).slice(0, 260))) : res(String(so).replace(/\n$/, ''))))
}
/** 在「第 n 个 tab」执行 JS */
function jsInTab(n, js) {
  return osa(['-e', 'on run argv', '-e', 'set n to (item 1 of argv) as integer', '-e', 'set js to item 2 of argv',
    '-e', 'tell application "Google Chrome" to return execute tab n of front window javascript js', '-e', 'end run', String(n), js])
}
/** 找到知乎 tab 的序号（没有则新建并激活） */
async function zhihuTab() {
  const out = await osa(['-e', `tell application "Google Chrome" to tell front window
set s to ""
repeat with i from 1 to count of tabs
set s to s & i & "\\t" & (URL of tab i) & "\\n"
end repeat
copy s to r
set s to ""
return (r & "ACTIVE=" & (active tab index))
end tell`])
  const lines = out.split('\n').filter(Boolean)
  const act = Number((lines.find((l) => l.startsWith('ACTIVE=')) || '').split('=')[1] || 0)
  for (const l of lines) {
    const [i, ...u] = l.split('\t')
    if (/zhihu\.com/.test(u.join('\t'))) return { n: Number(i), active: act }
  }
  const n = await osa(['-e', `tell application "Google Chrome" to tell front window
set active tab index to (make new tab at end of tabs with properties {URL:"https://www.zhihu.com/"})'s index
return active tab index
end tell`]).catch(async () => {
    const r = await osa(['-e', `tell application "Google Chrome" to tell front window
make new tab at end of tabs with properties {URL:"https://www.zhihu.com/"}
set active tab index to count of tabs
return count of tabs
end tell`])
    return r
  })
  return { n: Number(n), active: Number(n) }
}

const HOOK = `(function(){
  if (window.__h && window.__h.length) { window.__h = []; window.__seen = {}; window.__rounds = 0; window.__raw = 0; window.__done = false; }
  if (window.__ti) { clearInterval(window.__ti); }
  window.__h = window.__h || []; window.__seen = window.__seen || {}; window.__rounds = 0; window.__raw = 0; window.__done = false;
  var TH = ${THRESHOLD}, TN = ${TARGET_N};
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
        var ty = tg.type; if (ty !== 'answer' && ty !== 'article') continue;
        var v = Number(tg.voteup_count || tg.voteupCount || 0);
        if (!(v > TH)) continue;
        var title = ec(tg.title || (tg.question && tg.question.title) || '');
        if (!title) continue;
        var k = ty + ':' + tg.id; if (window.__seen[k]) continue; window.__seen[k] = 1;
        window.__h.push({ id: tg.id, type: ty, title: title, voteup: v,
          url: tg.url || (ty === 'answer' ? 'https://www.zhihu.com/question/' + ((tg.question||{}).id) + '/answer/' + tg.id : 'https://zhuanlan.zhihu.com/p/' + tg.id),
          author: (tg.author && tg.author.name) || '', created: tg.created_time || 0 });
      }
    } catch(e) {}
  }
  var of = window.fetch;
  window.fetch = function(){ var u = (typeof arguments[0] === 'string') ? arguments[0] : ((arguments[0] && arguments[0].url) || '');
    return of.apply(this, arguments).then(function(r){ try { r.clone().text().then(function(t){ push(u, t) }).catch(function(){}); } catch(e){} return r; }); };
  var oo = XMLHttpRequest.prototype.open, os2 = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(m, u){ this.__u = u; return oo.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function(){ var self = this;
    this.addEventListener('load', function(){ try { push(self.__u || '', self.responseText); } catch(e){} });
    return os2.apply(this, arguments); };
  window.__ti = setInterval(function(){
    window.__rounds++;
    window.scrollBy(0, 900 + Math.random() * 500);
    if (window.__h.length >= TN || window.__rounds > 2000) { window.__done = true; clearInterval(window.__ti); }
  }, 700);
  return 'hooked';
})()`

async function main() {
  let t = await zhihuTab()
  console.log('知乎 tab #' + t.n, '(当前活动 #' + t.active + ')')
  // 激活该 tab（必须，否则懒加载不触发）
  await osa(['-e', `tell application "Google Chrome" to set active tab index of front window to ${t.n}`])
  await sleep(1500)

  const login = await jsInTab(t.n, `window.__me = 'PENDING'; fetch('https://www.zhihu.com/api/v4/me',{credentials:'include'}).then(r=>r.json()).then(j=>{window.__me = (j&&j.name)?('LOGIN:'+j.name):'ANON'}).catch(e=>{window.__me='ERR'}); 'started'`)
  let me = 'PENDING'
  for (let i = 0; i < 30 && me === 'PENDING'; i++) { await sleep(500); me = await jsInTab(t.n, 'window.__me') }
  console.log('登录态:', me)
  if (!String(me).startsWith('LOGIN:')) { console.error('未登录'); process.exit(3) }

  t = await zhihuTab()  // 刷新序号
  console.log('注入 hook:', await jsInTab(t.n, HOOK))

  const t0 = Date.now()
  let prev = -1
  for (let i = 0; i < 900; i++) {
    await sleep(2500)
    t = await zhihuTab().catch(() => t)
    let s = '{}'
    try { s = await jsInTab(t.n, 'JSON.stringify({n:(window.__h||[]).length,r:window.__rounds||0,d:!!window.__done,raw:window.__raw||0,y:Math.round(window.scrollY||0),sy:document.documentElement.scrollHeight})') } catch {}
    let o = {}; try { o = JSON.parse(s) } catch {}
    if (i % 4 === 0 || (o.n || 0) !== prev) {
      console.log(`  ${((Date.now() - t0) / 1000) | 0}s 命中 ${o.n || 0}/${TARGET_N} | 滚动 ${o.r || 0} 轮 | API ${o.raw || 0} | y=${o.y || 0}/${o.sy || 0}${o.d ? ' [done]' : ''}`)
      prev = o.n || 0
    }
    if ((o.n || 0) >= TARGET_N || o.d) break
  }

  const dump = await jsInTab(t.n, 'JSON.stringify(window.__h||[])')
  let list = []; try { list = JSON.parse(dump) } catch { console.error('导出解析失败 len=', String(dump).length) }
  list.sort((a, b) => b.voteup - a.voteup)
  const picked = list.slice(0, TARGET_N)
  writeFileSync(join(ROOT, 'links/articles.json'), JSON.stringify(picked, null, 1))
  writeFileSync(join(ROOT, 'links/feed_all.json'), JSON.stringify(list, null, 1))
  const types = {}; picked.forEach((x) => { types[x.type] = (types[x.type] || 0) + 1 })
  console.log(`\n完成：>${THRESHOLD} 命中 ${list.length} 条 → 取 ${picked.length} 篇 ${JSON.stringify(types)}`)
  if (picked.length) console.log(`点赞区间: ${picked[picked.length - 1].voteup} ~ ${picked[0].voteup}`)
  await jsInTab(t.n, 'clearInterval(window.__ti); "stopped"').catch(() => {})
  process.exit(0)
}
main().catch((e) => { console.error('FATAL', e.message.slice(0, 300)); process.exit(1) })