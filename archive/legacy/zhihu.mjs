// templates/zhihu.mjs — 通用知乎下载器（人员号 / 机构号 / 专栏；正文带图；可断点续传）
// 用法:
//   1) 改下面 CONFIG
//   2) BH_WS="ws://127.0.0.1:PORT/devtools/browser/UUID" node templates/zhihu.mjs probe|links|content
// 依赖: 已开启远程调试的 Chrome（用户浏览器，保持登录态）
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'

// ===================== CONFIG =====================
const ROOT = process.cwd()                      // 项目根（在项目目录里跑）
const SOURCE = process.env.ZH_SOURCE || 'column' // 'person' | 'org' | 'column'
const TARGET = process.env.ZH_TARGET || ''       // person/org: slug；column: c_xxxxxx
// ==================================================

if (!process.env.BH_WS) { console.error('缺少 BH_WS（CDP WebSocket 地址）'); process.exit(2) }
if (!TARGET) { console.error('缺少 ZH_TARGET'); process.exit(2) }
mkdirSync(join(ROOT, 'links'), { recursive: true })
mkdirSync(join(ROOT, 'tmp_body'), { recursive: true })

const ws = new WebSocket(process.env.BH_WS)
let nextId = 1
const pending = new Map()
function cmd(method, params = {}, sid) { const id = nextId++; return new Promise((res, rej) => { pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) })) }) }
ws.onmessage = (ev) => { let m; try { m = JSON.parse(String(ev.data)) } catch { return }; if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) } }
async function ev(expression, sid) { const r = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sid); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || String(r.exceptionDetails.text || 'js')); return r.result.value }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const WORKTAB = join(ROOT, 'links/worktab_target.json')
let sessionId
async function connect(landing) {
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  const targets = ((await cmd('Target.getTargets')).targetInfos) || []
  let saved = null; try { saved = JSON.parse(readFileSync(WORKTAB, 'utf8')).targetId } catch {}
  let tab = targets.find((t) => t.type === 'page' && t.targetId === saved)
  if (!tab) {
    const any = targets.find((t) => t.type === 'page')
    const bctx = ((await cmd('Target.getTargetInfo', { targetId: any.targetId })).targetInfo || {}).browserContextId
    tab = await cmd('Target.createTarget', { url: 'about:blank', browserContextId: bctx, background: true })
    writeFileSync(WORKTAB, JSON.stringify({ targetId: tab.targetId, at: Date.now() }))
  }
  sessionId = (await cmd('Target.attachToTarget', { targetId: tab.targetId, flatten: true })).sessionId
  await cmd('Network.enable', {}, sessionId); await cmd('Page.enable', {}, sessionId)
  if (landing) { await cmd('Page.navigate', { url: landing }, sessionId); await sleep(4000) }
}

function landingUrl() {
  if (SOURCE === 'column') return `https://www.zhihu.com/column/${TARGET}`
  if (SOURCE === 'org') return `https://www.zhihu.com/org/${TARGET}/posts`
  return `https://www.zhihu.com/people/${TARGET}/posts`
}
function apiKind() { return SOURCE === 'org' ? 'members' : 'members' } // org 也走 members 接口（/orgs 会 404）

// ---------- HTML → Markdown（保留真实图 URL） ----------
function zh2md(html) {
  let s = String(html || '')
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  s = s.replace(/<img[^>]*(?:data-original|data-actualsrc|data-src|src)=["']([^"']+)["'][^>]*>/gi, (m, u) => `\n\n![图片](${String(u).replace(/"/g, '&quot;')})\n\n`)
  s = s.replace(/<img[^>]*>/gi, '')
  s = s.replace(/<figure[^>]*>/gi, '').replace(/<\/figure>/gi, '')
  s = s.replace(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/gi, (m, x) => `\n*${ci(x)}*\n`)
  s = s.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (m, x) => '\n```\n' + x.replace(/<[^>]+>/g, '').trim() + '\n```\n')
  s = s.replace(/<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi, (m, t, x) => `${'#'.repeat(+t[1])} ${ci(x)}`)
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (m, x) => '\n> ' + x.replace(/<br\s*\/?>/gi, '\n> ').replace(/<\/?[^>]+>/g, '').trim() + '\n')
  s = s.replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (m, x) => '\n' + x.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (m2, li) => `- ${ci(li)}\n`) + '\n')
  s = s.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (m, x) => { let n = 1; return '\n' + x.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (m2, li) => `${n++}. ${ci(li)}\n`) + '\n' })
  s = s.replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, (m, x) => `**${ci(x)}**`)
  s = s.replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, (m, x) => `**${ci(x)}**`)
  s = s.replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, (m, x) => `*${ci(x)}*`)
  s = s.replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, u, x) => { const t = ci(x); return t ? `[${t}](${u})` : '' })
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<p[^>]*>/gi, '')
  s = s.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
  s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n')
  return s.trim()
  function ci(x) { return String(x).replace(/<[^>]+>/g, '').trim() }
}

// ---------- phase: probe ----------
async function probe() {
  await connect(landingUrl())
  await sleep(1500)
  const r = await ev(`(async()=>{
    const out={};
    for (const [k,u] of Object.entries({
      articles:'https://www.zhihu.com/api/v4/${apiKind()}/${TARGET}/articles?include=content&limit=3&offset=0',
      items:'https://www.zhihu.com/api/v4/columns/${TARGET}/items?limit=3&offset=0',
      me:'https://www.zhihu.com/api/v4/me'
    })) { try{ const R=await fetch(u,{credentials:'include'}); const j=await R.json(); out[k]={st:R.status, totals:j.paging&&j.paging.totals, n:(j.data||[]).length, first:(j.data||[]).slice(0,3).map(x=>x.type+':'+(x.title||(x.question&&x.question.title)||'').slice(0,20))}; } catch(e){ out[k]={err:String(e).slice(0,60)} } }
    return JSON.stringify({title:document.title, out});
  })()`, sessionId)
  console.log('PROBE:', String(r).slice(0, 1200))
}

// ---------- phase: links ----------
async function cmdLinks() {
  await connect(landingUrl())
  await sleep(1200)
  const out = []
  let offset = 0, guard = 0
  while (guard++ < 200) {
    let page
    try {
      const u = SOURCE === 'column'
        ? `https://www.zhihu.com/api/v4/columns/${TARGET}/items?limit=20&offset=${offset}`
        : `https://www.zhihu.com/api/v4/members/${TARGET}/articles?include=content&limit=20&offset=${offset}`
      page = await ev(`(async()=>{ return await (await fetch(${JSON.stringify(u)},{credentials:'include'})).text() })()`, sessionId)
    } catch { console.log('eval err at', offset); break }
    if (!page || String(page).startsWith('ERR')) break
    let j = null; try { j = JSON.parse(page) } catch {}
    if (!j || !Array.isArray(j.data)) { console.log('bad page at', offset, String(page).slice(0, 120)); break }
    for (const x of j.data) {
      out.push({
        id: x.id,
        type: x.type || 'article',
        title: (x.title || (x.question && x.question.title) || '').trim(),
        url: x.url || `https://www.zhihu.com/${x.type === 'answer' ? 'answer' : 'p'}/${x.id}`,
        excerpt: (x.excerpt || '').slice(0, 120),
        created: x.created || 0, updated: x.updated || 0,
      })
    }
    if (j.paging && j.paging.is_end === true) break
    if (offset > 2000) break
    offset += j.data.length || 20
    await sleep(350)
  }
  const seen = new Set(); const clean = out.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)))
  writeFileSync(join(ROOT, 'links/articles.json'), JSON.stringify(clean, null, 1))
  const types = {}; clean.forEach((x) => { types[x.type] = (types[x.type] || 0) + 1 })
  console.log('LINKS total:', clean.length, JSON.stringify(types))
}

// ---------- phase: content ----------
async function cmdContent() {
  await connect(SOURCE === 'column' ? landingUrl() : 'https://www.zhihu.com/')
  const arts = JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8'))
  const PROG = join(ROOT, 'links/progress.json')
  const prog = (() => { try { return JSON.parse(readFileSync(PROG, 'utf8')) } catch { return {} } })()
  const LIMIT = parseInt(process.env.CONTENT_LIMIT || '0', 10)
  const fails = []
  for (let i = 0; i < arts.length; i++) {
    if (LIMIT && i >= LIMIT) break
    const it = arts[i]
    if (prog[it.id]) continue
    // A) 回答：走单条 API 直取全文（快且精确）
    if (it.type === 'answer') {
      let j = null
      for (let w = 0; w < 4 && !j; w++) {
        try { j = await ev(`(async()=>{ const R=await fetch('https://www.zhihu.com/api/v4/answers/${it.id}?include=content',{credentials:'include'}); if(R.status!==200) return null; return await R.json() })()`, sessionId) } catch {}
        if (!j) await sleep(600)
      }
      if (!j || !j.content) { console.log('FAIL ans', it.id); fails.push(it.id); continue }
      writeFileSync(join(ROOT, 'tmp_body', it.id + '.json'), JSON.stringify({ id: it.id, type: 'answer', title: (j.question && j.question.title || it.title || '').trim(), author: (j.author && j.author.name) || '', url: it.url, created: j.created_time || it.created, updated: it.updated, md: zh2md(j.content) }, null, 1), 'utf8')
    } else {
      // B) 文章：导航文章页，轮询正文容器（勿固定 sleep）
      await cmd('Page.navigate', { url: 'https://zhuanlan.zhihu.com/p/' + it.id }, sessionId)
      let data = null
      for (let w = 0; w < 26; w++) {
        try {
          const r = await ev(`(() => { const C=document.querySelector('.Post-RichTextContainer')||document.querySelector('.RichText'); if(!C) return null; const t=(document.querySelector('.Post-Title')||document.querySelector('h1')||{}).textContent||''; const a=(document.querySelector('.AuthorInfo-name')||{}).textContent||''; return {ok:1,title:(t||'').trim(),author:(a||'').trim(),html:C.innerHTML,url:location.href} })()`, sessionId)
          if (r && r.ok) { data = r; break }
        } catch {}
        await sleep(800)
      }
      if (!data) { console.log('FAIL art', it.id); fails.push(it.id); continue }
      writeFileSync(join(ROOT, 'tmp_body', it.id + '.json'), JSON.stringify({ id: it.id, type: 'article', title: data.title, author: (data.author || '').replace(/\u200b/g, ''), url: data.url, created: it.created, updated: it.updated, md: zh2md(data.html) }, null, 1), 'utf8')
    }
    prog[it.id] = 1
    if ((i + 1) % 10 === 0) { console.log('  进度', i + 1, '/', arts.length); writeFileSync(PROG, JSON.stringify(prog, null, 0)) }
    await sleep(200)
  }
  writeFileSync(PROG, JSON.stringify(prog, null, 0))
  console.log('CONTENT DONE. fetched:', Object.keys(prog).length, '/', arts.length, 'fails:', fails.length)
}

const phase = process.argv[2] || 'probe'
;(phase === 'probe' ? probe() : phase === 'links' ? cmdLinks() : phase === 'content' ? cmdContent() : Promise.reject(new Error('unknown phase ' + phase)))
  .then(() => process.exit(0)).catch((e) => { console.error('FATAL', e.message.slice(0, 300)); process.exit(1) })