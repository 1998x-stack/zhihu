#!/usr/bin/env node
/**
 * collect_dom.mjs — 采集知乎首页信息流中「赞同 > 1000」的内容 100 篇（DOM 解析版）
 * 为什么用 DOM：知乎请求经 Service Worker，window.fetch 劫持拿不到响应（实测 raw=0）。
 * 依赖：Chrome 已勾选 View→Developer→Allow JavaScript from Apple Events；知乎 tab 需激活（隐藏 tab 会节流懒加载）。
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { execFile } from 'node:child_process'

const ROOT = dirname(dirname(new URL(import.meta.url).pathname))
const TARGET_N = parseInt(process.argv[2] || '100', 10)
const THRESHOLD = parseInt(process.argv[3] || '1000', 10)
mkdirSync(join(ROOT, 'links'), { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function osa(args, timeoutMs = 90000) {
  return new Promise((res, rej) => execFile('osascript', args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (e, so, se) => e ? rej(new Error(String(se || e.message).slice(0, 260))) : res(String(so).replace(/\n$/, ''))))
}
const jsInTab = (n, js) => osa(['-e', 'on run argv',
  '-e', 'set n to (item 1 of argv) as integer', '-e', 'set js to item 2 of argv',
  '-e', 'tell application "Google Chrome" to return execute tab n of front window javascript js', '-e', 'end run', String(n), js])

async function zhihuTab() {
  const out = await osa(['-e', `tell application "Google Chrome" to tell front window
set s to ""
repeat with i from 1 to count of tabs
set s to s & i & "\\t" & (URL of tab i) & "\\n"
end repeat
return s & "ACTIVE=" & (active tab index)
end tell`])
  const lines = out.split('\n').filter(Boolean)
  const act = Number((lines.find((l) => l.startsWith('ACTIVE=')) || '').split('=')[1] || 0)
  for (const l of lines) { const [i, ...u] = l.split('\t'); if (/zhihu\.com/.test(u.join('\t'))) return { n: Number(i), active: act } }
  return { n: 0, active: act }
}

// 页面内解析：赞成数文本 → 数字；提取卡片
const EXTRACT = `(function(){
  var out = [], TH = ${THRESHOLD};
  function num(txt){
    txt = (txt || '').replace(/\\s+/g, '');
    var m = txt.match(/赞同([0-9.,]+)(万)?/);
    if (!m) return 0;
    var v = parseFloat(m[1].replace(/,/g, ''));
    if (m[2]) v *= 10000;
    return Math.round(v);
  }
  var cards = document.querySelectorAll('.ContentItem');
  for (var i = 0; i < cards.length; i++) {
    var c = cards[i];
    var ta = c.querySelector('.ContentItem-title a');
    if (!ta) continue;
    var href = ta.href || '';
    var vote = num(c.innerText || '');
    if (!(vote > TH)) continue;
    var au = c.querySelector('.AuthorInfo-name') || c.querySelector('[class*=AuthorInfo] a');
    var idm = href.match(/\\/answer\\/(\\d+)/);
    var pm = href.match(/\\/p\\/(\\d+)/);
    var type = idm ? 'answer' : (pm ? 'article' : '');
    if (!type) continue;
    out.push({ id: idm ? idm[1] : pm[1], type: type, title: (ta.innerText || '').trim(),
      url: href.split('?')[0], voteup: vote, author: au ? (au.innerText || '').trim() : '' });
  }
  // 顺带报告：卡片总数、页面滚动位置
  return JSON.stringify({ n: cards.length, y: Math.round(window.scrollY), h: document.documentElement.scrollHeight, items: out });
})()`

async function main() {
  let t = await zhihuTab()
  if (!t.n) { console.error('没有知乎 tab，请先在窗口打开 https://www.zhihu.com/'); process.exit(3) }
  if (t.active !== t.n) { await osa(['-e', `tell application "Google Chrome" to set active tab index of front window to ${t.n}`]); await sleep(1200) }
  console.log(`知乎 tab #${t.n} 已激活`)

  const byId = new Map()
  const t0 = Date.now()
  let stagnant = 0, lastY = -1
  for (let round = 1; round <= 400; round++) {
    let raw = '{}'
    try { raw = await jsInTab(t.n, EXTRACT) } catch (e) { console.log('  JS 调用失败:', e.message.slice(0, 80)) }
    let o = {}; try { o = JSON.parse(raw) } catch {}
    let added = 0
    for (const it of (o.items || [])) { const k = it.type + ':' + it.id; if (!byId.has(k)) { byId.set(k, it); added++ } }
    if (round % 5 === 1 || added) {
      console.log(`  ${((Date.now() - t0) / 1000) | 0}s 第${round}轮: 卡片 ${o.n || 0} | 命中 ${byId.size}/${TARGET_N} (+${added}) | y=${o.y || 0}/${o.h || 0}`)
    }
    if (byId.size >= TARGET_N) break
    // 滑到新位置；到底了就等一会儿再滑（触发懒加载）
    stagnant = (o.y === lastY) ? stagnant + 1 : 0
    lastY = o.y || -1
    const step = stagnant > 6 ? -600 : (1400 + Math.random() * 900)   // 卡住时回滚一点
    await jsInTab(t.n, `window.scrollBy(0, ${Math.round(step)}); 'ok'`).catch(() => {})
    await sleep(1100 + Math.random() * 500)
    t = await zhihuTab().catch(() => t)
  }

  const all = [...byId.values()].sort((a, b) => b.voteup - a.voteup)
  const picked = all.slice(0, TARGET_N)
  writeFileSync(join(ROOT, 'links/articles.json'), JSON.stringify(picked, null, 1))
  writeFileSync(join(ROOT, 'links/feed_all.json'), JSON.stringify(all, null, 1))
  const types = {}; picked.forEach((x) => { types[x.type] = (types[x.type] || 0) + 1 })
  console.log(`\n完成：命中(>${THRESHOLD}) ${all.length} 条 → 取 ${picked.length} 篇 ${JSON.stringify(types)}`)
  if (picked.length) console.log(`赞同区间: ${picked[picked.length - 1].voteup} ~ ${picked[0].voteup}`)
  process.exit(0)
}
main().catch((e) => { console.error('FATAL', e.message.slice(0, 300)); process.exit(1) })