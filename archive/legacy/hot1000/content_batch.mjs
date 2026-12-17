#!/usr/bin/env node
/**
 * content_batch.mjs — 批量并发抓全文（AppleScript 通道优化版）
 * 做法：一次 JS 里 Promise.all 并发取 BATCH 篇 → 轮询一次批量状态 → 逐篇取回 HTML（超长分片）
 * 相比逐篇轮询（~30s/篇），实测可降到 ~1-2s/篇。
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { execFile } from 'node:child_process'
import { zh2md } from './zh2md.mjs'

const ROOT = dirname(dirname(new URL(import.meta.url).pathname))
const BATCH = parseInt(process.env.BATCH || '5', 10)
mkdirSync(join(ROOT, 'tmp_body'), { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function osa(args, timeoutMs = 120000) {
  return new Promise((res, rej) => execFile('osascript', args, { timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024 }, (e, so, se) => e ? rej(new Error(String(se || e.message).slice(0, 300))) : res(String(so))))
}
const jsInTab = (n, js) => osa(['-e', 'on run argv', '-e', 'set n to (item 1 of argv) as integer', '-e', 'set js to item 2 of argv',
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
  const active = Number((lines.find((l) => l.startsWith('ACTIVE=')) || '').split('=')[1] || 0)
  const t = lines.filter((l) => !l.startsWith('ACTIVE=')).map((l) => { const [i, ...u] = l.split('\t'); return { n: Number(i), url: u.join('\t') } })
  return { n: (t.find((x) => /zhihu\.com/.test(x.url)) || {}).n || 0, active }
}

async function readBig(n, expr, len) {
  if (len <= 300000) return jsInTab(n, expr)
  let s = ''
  for (let p = 0; p < len; p += 250000) s += await jsInTab(n, `(${expr}).slice(${p}, ${p + 250000})`)
  return s
}

async function main() {
  const arts = JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8'))
  const PROG = join(ROOT, 'links/progress.json')
  const prog = (() => { try { return JSON.parse(readFileSync(PROG, 'utf8')) } catch { return {} } })()
  let cur = await zhihuTab()
  if (!cur.n) { console.error('没有知乎 tab'); process.exit(3) }
  if (cur.active !== cur.n) { await osa(['-e', `tell application "Google Chrome" to set active tab index of front window to ${cur.n}`]); await sleep(1000) }

  const todo = arts.filter((a) => !prog[a.id])
  const answers = todo.filter((a) => a.type === 'answer')
  const articles = todo.filter((a) => a.type === 'article')
  const fails = []
  console.log(`待抓 ${todo.length} 篇（回答 ${answers.length} / 文章 ${articles.length}），批大小 ${BATCH}`)

  // ---- 回答：批量并发 ----
  for (let i = 0; i < answers.length; i += BATCH) {
    const chunk = answers.slice(i, i + BATCH)
    const ids = chunk.map((x) => x.id)
    await jsInTab(cur.n, `(function(){ window.__b = {};
      var ids = ${JSON.stringify(ids)};
      ids.forEach(function(id){
        fetch('https://www.zhihu.com/api/v4/answers/' + id + '?include=content', { credentials:'include' })
          .then(function(r){ return r.ok ? r.json() : null })
          .then(function(j){ window.__b[id] = (j && j.content) ? { t:(j.question&&j.question.title)||'', a:(j.author&&j.author.name)||'', c:j.content, cr:j.created_time||0 } : 'EMPTY' })
          .catch(function(){ window.__b[id] = 'ERR' });
      });
      return 'started'; })()`)
    // 轮询批量完成
    let state = {}
    for (let t = 0; t < 40; t++) {
      await sleep(400)
      let r = ''
      try { r = await jsInTab(cur.n, `JSON.stringify({done:Object.keys(window.__b||{}).length, lens:Object.keys(window.__b||{}).reduce(function(o,k){o[k]=(typeof window.__b[k]==='object'&&window.__b[k])?(window.__b[k].c||'').length:-1;return o},{})})`) } catch { continue }
      try { state = JSON.parse(r.trim()) } catch { continue }
      if ((state.done || 0) >= ids.length) break
    }
    for (const it of chunk) {
      const len = (state.lens || {})[it.id]
      if (typeof len !== 'number' || len <= 0) { fails.push(it.id); console.log(`  FAIL ${it.id} (${len === -1 ? '空/错误' : '无内容'})`); continue }
      const html = await readBig(cur.n, `window.__b['${it.id}'].c`, len)
      const meta = JSON.parse(await jsInTab(cur.n, `JSON.stringify({t:window.__b['${it.id}'].t,a:window.__b['${it.id}'].a,cr:window.__b['${it.id}'].cr})`))
      writeFileSync(join(ROOT, 'tmp_body', it.id + '.json'), JSON.stringify({
        id: it.id, type: 'answer', title: (meta.t || it.title || '').trim(), author: meta.a || '', url: it.url,
        voteup: it.voteup, created: meta.cr || 0, md: zh2md(html),
      }, null, 1), 'utf8')
      prog[it.id] = 1
    }
    writeFileSync(PROG, JSON.stringify(prog, null, 0))
    const done = answers.slice(0, Math.min(i + BATCH, answers.length)).filter((x) => prog[x.id]).length
    console.log(`  回答 ${done}/${answers.length}  (本批 ${chunk.length - fails.filter((f) => chunk.some((c) => c.id === f)).length}/${chunk.length})`)
    cur = await zhihuTab().catch(() => cur)
    await jsInTab(cur.n, 'delete window.__b; "clean"').catch(() => {})
  }

  // ---- 文章：页面导航 ----
  for (const it of articles) {
    await osa(['-e', `tell application "Google Chrome" to set URL of tab ${cur.n} of front window to "https://zhuanlan.zhihu.com/p/${it.id}"`])
    let ok = null
    for (let t = 0; t < 25; t++) {
      await sleep(700)
      let r = ''
      try { r = await jsInTab(cur.n, `(function(){var c=document.querySelector('.Post-RichTextContainer')||document.querySelector('.RichText');var h=document.querySelector('.Post-Title')||document.querySelector('h1');var a=document.querySelector('.AuthorInfo-name');return JSON.stringify({ok:!!c,len:c?c.innerHTML.length:0,title:h?(h.innerText||'').trim():'',author:a?(a.innerText||'').trim():''})})()`) } catch { continue }
      try { ok = JSON.parse(r.trim()) } catch { continue }
      if (ok && ok.ok && ok.len > 50) break
    }
    if (!ok || !ok.ok) { fails.push(it.id); console.log('  FAIL article', it.id); continue }
    const html = await readBig(cur.n, `(function(){var c=document.querySelector('.Post-RichTextContainer')||document.querySelector('.RichText');return c.innerHTML})()`, ok.len)
    writeFileSync(join(ROOT, 'tmp_body', it.id + '.json'), JSON.stringify({
      id: it.id, type: 'article', title: ok.title || it.title, author: ok.author || '', url: it.url,
      voteup: it.voteup, created: 0, md: zh2md(html),
    }, null, 1), 'utf8')
    prog[it.id] = 1
    writeFileSync(PROG, JSON.stringify(prog, null, 0))
    console.log('  文章完成', it.id)
  }

  const total = Object.keys(prog).length
  console.log(`\nCONTENT DONE: ${total}/${arts.length}, fails=${fails.length}`, fails.slice(0, 10).join(','))
  process.exit(0)
}
main().catch((e) => { console.error('FATAL', e.message.slice(0, 300)); process.exit(1) })