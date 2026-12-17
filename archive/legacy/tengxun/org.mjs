#!/usr/bin/env node
/** 腾讯技术工程 知乎机构号抓取（CDP 直驱用户 Chrome，复用 zi-hi 同套逻辑） */
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const WS_URL = process.env.BH_WS
if (!WS_URL) { console.error('set BH_WS'); process.exit(2) }
const ws = new WebSocket(WS_URL)
let nextId = 1
const pending = new Map()
function cmd(method, params = {}, sid) { const id = nextId++; return new Promise((res, rej) => { pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) })) }) }
ws.onmessage = (ev) => { let m; try { m = JSON.parse(String(ev.data)) } catch { return }; if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) } }
async function ev(expression, sid) { const r = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sid); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || String(r.exceptionDetails.text || 'js')); return r.result.value }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const WORKTAB_FILE = join(ROOT, 'links/worktab_target.json')
let sessionId
async function getWorkTab() {
  const targets = ((await cmd('Target.getTargets')).targetInfos) || []
  let saved = null
  try { saved = JSON.parse(readFileSync(WORKTAB_FILE, 'utf8')).targetId } catch {}
  let tab = targets.find((t) => t.type === 'page' && t.targetId === saved)
  if (!tab) {
    const any = targets.find((t) => t.type === 'page')
    const ti = await cmd('Target.getTargetInfo', { targetId: any.targetId })
    const bctx = ((ti.targetInfo) || {}).browserContextId
    tab = await cmd('Target.createTarget', { url: 'about:blank', browserContextId: bctx, background: true })
    writeFileSync(WORKTAB_FILE, JSON.stringify({ targetId: tab.targetId, at: Date.now() }))
    console.log('[worktab] created', (tab.targetId || '').slice(0, 20))
  }
  return tab
}
async function connect(landing) {
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  const tab = await getWorkTab()
  const { sessionId: sid } = await cmd('Target.attachToTarget', { targetId: tab.targetId, flatten: true })
  sessionId = sid
  await cmd('Network.enable', {}, sid); await cmd('Page.enable', {}, sid)
  if (landing && landing !== 'about:blank') await nav(landing)
}
async function nav(url) { await cmd('Page.navigate', { url }, sessionId); await sleep(5000) }

const SLUG = 'teng-xun-ji-zhu-gong-cheng'
const phase = process.argv[2] || 'probe'

async function probe() {
  await connect(`https://www.zhihu.com/org/${SLUG}/posts`)
  await sleep(2000)
  const r = await ev(`(async()=>{
    const out=[];
    const us=[
      'https://www.zhihu.com/api/v4/orgs/${SLUG}/articles?include=content&limit=3&offset=0',
      'https://www.zhihu.com/api/v4/orgs/${SLUG}/posts?limit=3&offset=0',
      'https://www.zhihu.com/api/v4/members/${SLUG}/articles?include=content&limit=3&offset=0'
    ];
    for(const u of us){ try{ const R=await fetch(u,{credentials:'include'}); const T=await R.text(); let j=null; try{j=JSON.parse(T)}catch{}; out.push({u:u.split('zhihu.com')[1].slice(0,70), st:R.status, total: j&&j.paging?j.paging.totals:null, head: T.slice(0,200)}); }catch(e){ out.push({u:u.slice(0,70), err:String(e)}) } }
    return JSON.stringify(out);
  })()`, sessionId)
  console.log('PROBE:', String(r).slice(0, 1400))
  process.exit(0)
}
async function main() {
  if (phase === 'probe') return probe()
  if (phase === 'links') return cmdLinks()
  if (phase === 'content') return cmdContent()
  console.log('unknown phase', phase); process.exit(1)
}
main().catch((e) => { console.error('FATAL', e.message.slice(0, 300)); process.exit(1) })

async function cmdLinks() {
  await connect(`https://www.zhihu.com/org/${SLUG}/posts`)
  await sleep(1500)
  const out = []
  let offset = 0, guard = 0
  while (guard++ < 120) {
    let page
    try {
      page = await ev(`(async()=>{
        const u='https://www.zhihu.com/api/v4/members/${SLUG}/articles?include=content&limit=20&offset='+${offset};
        try{ const R=await fetch(u,{credentials:'include'}); return await R.text(); }catch(e){ return 'ERR '+e }
      })()`, sessionId)
    } catch { console.log('eval err at', offset); break }
    if (!page || page.startsWith('ERR')) { console.log('fetch fail at', offset); break }
    let j = null; try { j = JSON.parse(page) } catch {}
    if (!j || !Array.isArray(j.data)) { console.log('bad page at', offset, 'HEAD:', String(page).slice(0,160)); break }
    const items = j.data
    for (const it of items) {
      out.push({ id: it.id, title: (it.title || '').trim(), excerpt: (it.excerpt || '').slice(0, 120), vote: it.voteup || 0, comment: it.comment_count || 0, updated: it.updated || 0, url: it.url || '' })
    }
    if (j.paging && j.paging.is_end === true) { console.log('end at offset', offset); break }
    if (offset >= 900) { console.log('cap 900'); break }
    offset += items.length || 20
    await sleep(400)
  }
  const seen = new Set(); const clean = out.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)))
  writeFileSync(join(ROOT, 'links/articles.json'), JSON.stringify(clean, null, 1))
  console.log('LINKS total:', clean.length)
  process.exit(0)
}

// Phase content: 逐篇抓正文 → markdown（断点续传）
function zh2md(html) {
  let s = String(html || '')
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  s = s.replace(/<img[^>]*(?:data-original|src)=["']([^"']+)["'][^>]*>/gi, (m, u) => `\n\n![图片](${q(u)})\n\n`)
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
  s = s.replace(/<[^>]+>/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n')
  return s.trim()
  function ci(x) { return String(x).replace(/<[^>]+>/g, '').trim() }
  function q(u) { return String(u).replace(/"/g, '&quot;') }
}
async function cmdContent() {
  await connect('https://www.zhihu.com/')
  const arts = JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8'))
  const PROG = join(ROOT, 'links/progress.json')
  const prog = (() => { try { return JSON.parse(readFileSync(PROG, 'utf8')) } catch { return {} } })()
  const LIMIT = parseInt(process.env.CONTENT_LIMIT || '0', 10)
  let fails = []
  for (let i = 0; i < arts.length; i++) {
    if (LIMIT && i >= LIMIT) break
    const it = arts[i]
    if (prog[it.id]) continue
    await cmd('Page.navigate', { url: 'https://zhuanlan.zhihu.com/p/' + it.id }, sessionId)
    let data = null
    for (let w = 0; w < 26; w++) {
      try {
        const r = await ev(`(() => {
          const C = document.querySelector('.Post-RichTextContainer') || document.querySelector('.RichText');
          if (!C) return null;
          const t = (document.querySelector('.Post-Title') || document.querySelector('h1') || {}).textContent || '';
          const a = (document.querySelector('.AuthorInfo-name') || {}).textContent || '';
          return { ok: 1, title: (t || '').trim(), author: (a || '').trim(), html: C.innerHTML, url: location.href };
        })()`, sessionId)
        if (r && r.ok) { data = r; break }
      } catch {}
      await sleep(800)
    }
    if (!data) { console.log('FAIL', it.id, (it.title || '').slice(0, 30)); fails.push(it.id); continue }
    writeFileSync(join(ROOT, 'tmp_body', it.id + '.json'), JSON.stringify({ id: it.id, title: data.title, author: (data.author || '腾讯技术工程').replace(/\u200b/g, ''), url: data.url, md: zh2md(data.html) }, null, 1), 'utf8')
    prog[it.id] = 1
    if ((i + 1) % 25 === 0) { console.log('  进度', i + 1, '/', arts.length); writeFileSync(PROG, JSON.stringify(prog, null, 0)) }
    await sleep(300)
  }
  writeFileSync(PROG, JSON.stringify(prog, null, 0))
  console.log('CONTENT DONE. fetched:', Object.keys(prog).length, '/', arts.length, 'fails:', fails.length, fails.slice(0, 10).join(','))
  process.exit(0)
}
