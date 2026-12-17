#!/usr/bin/env node
/**
 * content_as.mjs — 通过 AppleScript 通道抓 100 篇全文（复用窗口登录态）
 *   · answer：页面内 fetch /api/v4/answers/{id}?include=content（异步 → 全局变量 + 轮询）
 *   · article：把 tab 导航到 zhuanlan 页面，读 .Post-RichTextContainer 的 innerHTML
 * 断点续传：tmp_body/<id>.json 已存在则跳过
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { execFile } from 'node:child_process'
import { zh2md } from './zh2md.mjs'

const ROOT = dirname(dirname(new URL(import.meta.url).pathname))
mkdirSync(join(ROOT, 'tmp_body'), { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function osa(args, timeoutMs = 120000) {
  return new Promise((res, rej) => execFile('osascript', args, { timeout: timeoutMs, maxBuffer: 128 * 1024 * 1024 }, (e, so, se) => e ? rej(new Error(String(se || e.message).slice(0, 300))) : res(String(so))))
}
const jsInTab = (n, js) => osa(['-e', 'on run argv',
  '-e', 'set n to (item 1 of argv) as integer',
  '-e', 'set js to item 2 of argv',
  '-e', 'tell application "Google Chrome" to return execute tab n of front window javascript js', '-e', 'end run', String(n), js])

async function tabs() {
  const out = await osa(['-e', `tell application "Google Chrome" to tell front window
set s to ""
repeat with i from 1 to count of tabs
set s to s & i & "\\t" & (URL of tab i) & "\\n"
end repeat
return s & "ACTIVE=" & (active tab index)
end tell`])
  const lines = out.split('\n').filter(Boolean)
  const active = Number((lines.find((l) => l.startsWith('ACTIVE=')) || '').split('=')[1] || 0)
  const list = lines.filter((l) => !l.startsWith('ACTIVE=')).map((l) => { const [i, ...u] = l.split('\t'); return { n: Number(i), url: u.join('\t') } })
  return { list, active }
}
const pickWork = async () => {
  const { list } = await tabs()
  const hit = list.find((t) => /zhihu\.com/.test(t.url))
  if (!hit) throw new Error('没有知乎 tab')
  return hit.n
}

async function fetchAnswer(n, id) {
  // 启动异步抓取
  await jsInTab(n, `window.__c = {s:'PENDING'}; fetch('https://www.zhihu.com/api/v4/answers/${id}?include=content',{credentials:'include'})
    .then(function(r){ return r.json() }).then(function(j){
      window.__c = { s: j && j.content ? 'OK' : 'NOCONTENT', title: (j && j.question && j.question.title) || '', author: (j && j.author && j.author.name) || '', html: (j && j.content) || '', created: (j && j.created_time) || 0 };
    }).catch(function(e){ window.__c = { s: 'ERR', msg: String(e) } }); 'started'`)
  for (let i = 0; i < 60; i++) {
    await sleep(350)
    let r = ''
    try { r = await jsInTab(n, 'JSON.stringify({s:window.__c.s, len:(window.__c.html||"").length, t:window.__c.title||"", a:window.__c.author||"", c:window.__c.created||0})') } catch { continue }
    let o = {}; try { o = JSON.parse(r.trim()) } catch { continue }
    if (o.s === 'OK') {
      let html = ''
      if ((o.len || 0) > 300000) {
        for (let p = 0; p < o.len; p += 250000) html += await jsInTab(n, `window.__c.html.slice(${p}, ${p + 250000})`)
      } else {
        html = await jsInTab(n, 'window.__c.html')
      }
      return { title: o.t, author: o.a, created: o.c, html }
    }
    if (o.s === 'NOCONTENT' || o.s === 'ERR') return null
  }
  return null
}

async function fetchArticle(n, id) {
  await osa(['-e', `tell application "Google Chrome" to set URL of tab ${n} of front window to "https://zhuanlan.zhihu.com/p/${id}"`])
  for (let i = 0; i < 30; i++) {
    await sleep(700)
    let r = ''
    try { r = await jsInTab(n, `(function(){ var c = document.querySelector('.Post-RichTextContainer') || document.querySelector('.RichText'); var t = document.querySelector('.Post-Title') || document.querySelector('h1'); return JSON.stringify({ ok: !!c, len: c ? c.innerHTML.length : 0, title: t ? (t.innerText||'').trim() : '' }); })()`) } catch { continue }
    let o = {}; try { o = JSON.parse(r.trim()) } catch { continue }
    if (o.ok && o.len > 50) {
      let html = ''
      if (o.len > 300000) { for (let p = 0; p < o.len; p += 250000) html += await jsInTab(n, `(function(){var c=document.querySelector('.Post-RichTextContainer')||document.querySelector('.RichText');return c.innerHTML.slice(${p},${p + 250000})})()`) }
      else html = await jsInTab(n, `(function(){var c=document.querySelector('.Post-RichTextContainer')||document.querySelector('.RichText');return c.innerHTML})()`)
      const au = await jsInTab(n, `(function(){var a=document.querySelector('.AuthorInfo-name');return a?(a.innerText||'').trim():''})()`).catch(() => '')
      return { title: o.title, author: String(au).trim(), created: 0, html }
    }
  }
  return null
}

async function main() {
  const arts = JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8'))
  let n = await pickWork()
  await osa(['-e', `tell application "Google Chrome" to set active tab index of front window to ${n}`])
  const PROG = join(ROOT, 'links/progress.json')
  const prog = (() => { try { return JSON.parse(readFileSync(PROG, 'utf8')) } catch { return {} } })()
  const fails = []
  for (let i = 0; i < arts.length; i++) {
    const it = arts[i]
    if (prog[it.id]) continue
    let got = null
    try { got = it.type === 'answer' ? await fetchAnswer(n, it.id) : await fetchArticle(n, it.id) } catch (e) { got = null }
    if (!got || !got.html || got.html.length < 30) { fails.push(it.id); console.log(`  FAIL ${it.id} ${it.type} ${(it.title || '').slice(0, 22)}`); continue }
    writeFileSync(join(ROOT, 'tmp_body', it.id + '.json'), JSON.stringify({
      id: it.id, type: it.type, title: (got.title || it.title || '').trim(), author: got.author || '', url: it.url,
      voteup: it.voteup, created: got.created || it.created || 0, md: zh2md(got.html),
    }, null, 1), 'utf8')
    prog[it.id] = 1
    if ((i + 1) % 10 === 0) { console.log(`  进度 ${i + 1}/${arts.length}`); writeFileSync(PROG, JSON.stringify(prog, null, 0)) }
    n = await pickWork().catch(() => n)
  }
  writeFileSync(PROG, JSON.stringify(prog, null, 0))
  console.log(`CONTENT DONE: ${Object.keys(prog).length}/${arts.length}, fails=${fails.length}`, fails.slice(0, 8).join(','))
  process.exit(0)
}
main().catch((e) => { console.error('FATAL', e.message.slice(0, 300)); process.exit(1) })