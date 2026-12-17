#!/usr/bin/env node
/**
 * drive.mjs — drive the REAL (logged-in) Chrome over its DevTools ws to
 * enumerate + fetch all articles of a zhihu user, writing raw bodies to
 * tmp_body/. Resumable. Single browser-ws client.
 *
 * Usage:
 *   BH_WS="ws://127.0.0.1:62788/devtools/browser/<uuid>" TOK=yi-ge-sha-zi-38-98 node drive.mjs probe
 *   ... links    # phase 1: enumerate article list -> links/articles.json
 *   ... content  # phase 2: per-article body -> tmp_body/<id>.json  (resumable)
 *   ... stats
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const WS_URL = process.env.BH_WS
const TOK = process.env.TOK || 'yi-ge-sha-zi-38-98'
const LINKS_FILE = join(ROOT, 'links', 'articles.json')
const PROG_FILE = join(ROOT, 'links', 'progress.json')
const BODY_DIR = join(ROOT, 'tmp_body')
const API = 'https://www.zhihu.com/api/v4'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!WS_URL) { console.error('set BH_WS'); process.exit(2) }
mkdirSync(BODY_DIR, { recursive: true })
mkdirSync(join(ROOT, 'links'), { recursive: true })

// ---------- CDP ----------
const ws = new WebSocket(WS_URL)
let nextId = 1
const pending = new Map()
function cmd(method, params = {}, sessionId) {
  const id = nextId++
  return new Promise((res, rej) => {
    pending.set(id, { res, rej })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
}
ws.onmessage = (ev) => {
  let m; try { m = JSON.parse(String(ev.data)) } catch { return }
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id); pending.delete(m.id)
    m.error ? rej(new Error(m.error.message)) : res(m.result)
  }
}
function ev(expression, sessionId, awaitPromise = true) {
  return cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise }, sessionId)
    .then((r) => {
      if (r.exceptionDetails) throw new Error('JS: ' + ((r.exceptionDetails.exception || {}).description || 'err').slice(0, 200))
      return r.result.value
    })
}

let sessionId = null
async function connect() {
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  const targets = ((await cmd('Target.getTargets')).targetInfos) || []
  const zh = targets.filter((t) => t.type === 'page' && (t.url || '').includes('zhihu.com'))
  const logged = zh.find((t) => !(t.url || '').includes('/signin')) || zh.find((t) => (t.title || '').includes('首页'))
  if (!logged) { console.error('no logged-in zhihu page target; pages:', zh.map((t) => t.url.slice(0, 50)).join(' | ')); process.exit(3) }
  const ti = await cmd('Target.getTargetInfo', { targetId: logged.targetId })
  const bctx = ((ti.targetInfo) || {}).browserContextId
  const t = await cmd('Target.createTarget', { url: 'https://www.zhihu.com/', browserContextId: bctx, background: true })
  const { sessionId: sid } = await cmd('Target.attachToTarget', { targetId: t.targetId, flatten: true })
  sessionId = sid
  await cmd('Network.enable', {}, sid)
  await cmd('Page.enable', {}, sid)
  await sleep(4000)
  let st
  try {
    st = await ev(`(() => { let c=''; try { c = document.cookie } catch(e) {} return JSON.stringify({u:location.href, zc0: c.includes('z_c0='), cLen: c.length}) })()`, sid)
  } catch (e) { st = 'err:' + e.message.slice(0, 60) }
  console.log('[work tab]', st)
  if (!String(st).includes('zhihu.com')) {
    // page not on zhihu yet — retry navigation
    console.log('  retrying zhihu load...')
    await cmd('Page.navigate', { url: 'https://www.zhihu.com/' }, sid)
    await sleep(6000)
    try { st = await ev(`(() => { let c=''; try { c = document.cookie } catch(e) {} return JSON.stringify({u:location.href, zc0: c.includes('z_c0=')}) })()`, sid) } catch {}
    console.log('[work tab retry]', st)
  }
  return bctx
}

async function nav(url, settle = 3000) {
  await cmd('Page.navigate', { url }, sessionId)
  await sleep(settle)
}

// ---------- in-page fetch helpers ----------
async function pageFetch(url) {
  return ev(`(async () => {
    const R = await fetch(${JSON.stringify(url)}, {credentials:'include'});
    const T = await R.text();
    let J = null; try { J = JSON.parse(T) } catch (e) {}
    return JSON.stringify({status: R.status, json: J});
  })()`, sessionId)
}

// ---------- phase: probe ----------
const PROBE_JS = `(async () => {
  const T = ${JSON.stringify(TOK)};
  const url = 'https://www.zhihu.com/api/v4/members/'+T+'/articles?include=content&limit=3&offset=0';
  const tries = [];
  function rec(name, mode){ return {name, mode} }
  const M = [];
  try {
    let R = await fetch(url, {credentials:'include'});
    M.push({name:'fetch-plain', status: R.status, body: (await R.text()).slice(0,200)});
  } catch(e){ M.push({name:'fetch-plain', err:String(e).slice(0,80)}) }
  try {
    let R = await fetch(url, {credentials:'include', headers:{'x-requested-with':'fetch'}});
    M.push({name:'fetch-xrw', status: R.status, body: (await R.text()).slice(0,200)});
  } catch(e){ M.push({name:'fetch-xrw', err:String(e).slice(0,80)}) }
  try {
    const P = new Promise((res,rej)=>{
      const x = new XMLHttpRequest();
      x.open('GET', url, true);
      x.setRequestHeader('x-requested-with','XMLHttpRequest');
      x.onreadystatechange = () => { if (x.readyState===4) res({status:x.status, body:String(x.responseText).slice(0,200)}) };
      x.onerror = ()=> rej(new Error('xhr error'));
      x.send();
    });
    const r = await P;
    M.push({name:'xhr', status:r.status, body:r.body});
  } catch(e){ M.push({name:'xhr', err:String(e).slice(0,80)}) }
  return JSON.stringify(M);
})()`

async function probe() {
  const res = await ev(PROBE_JS, sessionId)
  console.log('probe variants:', res)
}

// ---------- phase: links ----------
async function cmdLinks() {
  const seen = new Map()
  let offset = 0
  let noNew = 0
  for (let i = 0; i < 400; i++) {
    const { status, json } = JSON.parse(await pageFetch(`${API}/members/${TOK}/articles?include=data[*].content&limit=100&offset=${offset}`))
    if (status !== 200 || !json || !json.data) { console.log(`resp @o=${offset} status ${status} ${JSON.stringify(json).slice(0,160)}`); break }
    let added = 0
    for (const x of json.data) {
      const id = String(x.id)
      if (seen.has(id)) continue
      seen.set(id, {
        id, title: (x.title || '').slice(0, 300), excerpt: (x.excerpt || '').slice(0, 500),
        voteup: x.voteup_count, comment: x.comment_count, updated: x.updated || x.created || null,
        url: x.url || `https://zhuanlan.zhihu.com/p/${id}`,
      })
      added++
    }
    noNew = added === 0 ? noNew + 1 : 0
    const end = json.paging && json.paging.is_end
    console.log(`@o${offset} n=${json.data.length} added=${added} seen=${seen.size} end=${end} totals=${json.paging && json.paging.totals} first=${(json.data[0]||{}).title&&String(json.data[0].title).slice(0,14)} last=${(json.data[json.data.length-1]||{}).title&&String(json.data[json.data.length-1].title).slice(0,14)}`)
    if (end) break
    if (noNew >= 4) break
    offset += json.data.length // self-consistent: advance by what was returned
    await sleep(800)
  }
  writeFileSync(LINKS_FILE, JSON.stringify([...seen.values()], null, 2))
  console.log('links written (dedup):', seen.size)
}

// ---------- phase: links1 (fine sweep, limit=1) ----------
async function cmdLinks1() {
  const seen = new Map()
  for (let off = 0; off <= 300; off++) {
    const { status, json } = JSON.parse(await pageFetch(`${API}/members/${TOK}/articles?include=content&limit=1&offset=${off}`))
    if (status !== 200 || !json || !json.data) { console.log(`@o=${off} status ${status} ${JSON.stringify(json).slice(0,100)}`); break }
    for (const x of json.data) {
      const id = String(x.id)
      if (seen.has(id)) continue
      seen.set(id, {
        id, title: (x.title || '').slice(0, 300), excerpt: (x.excerpt || '').slice(0, 500),
        voteup: x.voteup_count, comment: x.comment_count, updated: x.updated || x.created || null,
        url: x.url || `https://zhuanlan.zhihu.com/p/${id}`,
      })
    }
    if (off % 20 === 0) console.log(`o=${off} seen=${seen.size} end=${json.paging && json.paging.is_end}`)
    if (json.paging && json.paging.is_end) break
    await sleep(120)
  }
  writeFileSync(LINKS_FILE, JSON.stringify([...seen.values()], null, 2))
  console.log('fine sweep links:', seen.size)
}

// ---------- phase: cc (column contributions) ----------
async function cmdCc() {
  const seen = new Map()
  if (existsSync(LINKS_FILE)) {
    for (const it of JSON.parse(readFileSync(LINKS_FILE, 'utf8'))) seen.set(it.id, it)
  }
  let offset = 0
  for (let i = 0; i < 40; i++) {
    const { status, json } = JSON.parse(await pageFetch(`${API}/members/${TOK}/column-contributions?limit=20&offset=${offset}`))
    if (status !== 200 || !json || !json.data) { console.log(`cc @o=${offset}: ${status} ${JSON.stringify(json).slice(0,120)}`); break }
    for (const c of json.data) {
      const a = c.article || c.feedArticle || c
      let id = String(a.id || '')
      let title = (a.title || '').trim()
      if (!id && a.url && a.url.includes('/p/')) id = String(a.url).match(/\/p\/(\d+)/)[1]
      if (!id || !title) continue
      if (seen.has(id)) { seen.get(id).src = 'cc' ; continue }
      seen.set(id, {
        id, title, excerpt: (a.excerpt || a.pureText || '').slice(0, 400),
        voteup: 0, comment: 0, updated: null,
        url: a.url || `https://zhuanlan.zhihu.com/p/${id}`,
        src: 'cc', column: (c.column && c.column.title) || '',
      })
    }
    console.log(`cc @o=${offset} n=${json.data.length} seen=${seen.size} end=${json.paging && json.paging.is_end}`)
    if (!json.paging || json.paging.is_end) break
    offset += json.data.length
    await sleep(700)
  }
  writeFileSync(LINKS_FILE, JSON.stringify([...seen.values()], null, 2))
  console.log('merged links (after cc):', seen.size)
}

// ---------- phase: colprobe ----------
async function colProbe() {
  const cols = process.argv[3] ? process.argv[3].split(',') : ['c_2060106986348339236']
  const col = cols[0]
  const r = JSON.parse(await pageFetch(`https://www.zhihu.com/api/v4/columns/${col}/items?limit=5&offset=0`))
  console.log('st', r.status)
  const J = r.json
  console.log('paging:', J && JSON.stringify(J.paging).slice(0, 160))
  const d = (J && J.data || [])[0]
  console.log('item keys:', d && Object.keys(d).join(','))
  console.log('item:', JSON.stringify(d || {}).slice(0, 700))
}

// ---------- phase: columns ----------
async function cmdColumns() {
  const cols = (process.argv[3] || 'c_2060106986348339236,c_1947195279183938273,c_1921662707293205253,c_1914498979909051324,c_1911191406371935812,c_1434461815036604416,c_1430068779976441856,c_1377520382921113600').split(',')
  const all = []
  for (const col of cols) {
    let offset = 0
    for (let i = 0; i < 60; i++) {
      const { status, json } = JSON.parse(await pageFetch(`https://www.zhihu.com/api/v4/columns/${col}/items?limit=20&offset=${offset}`))
      if (status !== 200 || !json || !json.data) { console.log(`col ${col} @${offset}: ${status} ${JSON.stringify(json).slice(0,100)}`); break }
      for (const it of json.data) {
        const c = it
        const entry = {
          col,
          id: String((c && c.id != null) ? c.id : ''),
          title: (c && c.title || '').slice(0, 200),
          type: (c && c.type) || '',
          authorId: c && c.author && (c.author.id != null ? String(c.author.id) : (c.author.url_token || '')),
          url: c && c.url || '',
          isFree: c && c.is_free != null ? c.is_free : null,
        }
        all.push(entry)
      }
      console.log(`col ${col} off=${offset} n=${json.data.length} end=${json.paging && json.paging.is_end} total=${json.paging && json.paging.totals}`)
      if (!json.paging || json.paging.is_end) break
      offset += json.data.length
      await sleep(600)
    }
  }
  const byId = new Map()
  for (const e of all) if (e.id) byId.set(e.id, e)
  writeFileSync(join(ROOT, 'links', 'column_items.json'), JSON.stringify([...byId.values()], null, 2))
  console.log('column items unique:', byId.size)
}

// ---------- phase: content ----------
function loadProg() {
  if (existsSync(PROG_FILE)) return JSON.parse(readFileSync(PROG_FILE, 'utf8'))
  return { done: {}, failed: [], startedAt: new Date().toISOString() }
}
function saveProg(p) { writeFileSync(PROG_FILE, JSON.stringify(p, null, 2)) }

// in-page extractor for a zhuanlan article
const EXTRACT_JS = `(() => {
  const c = document.querySelector('.Post-RichTextContainer') || document.querySelector('.Post-RichTextContainer2') || document.querySelector('.RichText');
  let title = ((document.querySelector('h1.Post-Title')||{}).textContent || '').trim();
  if (!title) title = ((document.querySelector('.Post-Title')||{}).textContent||'') || '';
  const author = ((document.querySelector('.AuthorInfo-name, .UserLink-link')||{}).textContent || '').trim();
  let content = c ? c.innerHTML : '';
  if (content.length > 200000) content = content.slice(0, 200000) + '[TRUNCATED]';
  const vote = ((document.querySelector('.VoteButton .icon')||{}).parentNode ? '' : '');
  const voteCount = (document.querySelector('meta[itemprop="upvoteCount"]')||{}).getAttribute ? ({a:(document.querySelector('meta[itemprop="upvoteCount"]'))}) : null;
  let vcount = null;
  const meta = document.querySelector('meta[itemprop="upvoteCount"]');
  if (meta) vcount = meta.getAttribute('content');
  const ccountMeta = document.querySelector('meta[itemprop="commentCount"]');
  let ccount = ccountMeta ? ccountMeta.getAttribute('content') : null;
  return JSON.stringify({ ok: !!c, title, author, content: content || '', len: content.length, vote: vcount, comment: ccount });
})()`

async function fetchOne(link) {
  await nav(`https://zhuanlan.zhihu.com/p/${link.id}`, 3200)
  let r
  try { r = JSON.parse(await ev(EXTRACT_JS, sessionId)) }
  catch (e) { throw new Error('extract failed: ' + e.message.slice(0, 120)) }
  if (!r.ok || !r.content) throw new Error('no content container')
  return r
}

// naive HTML->Markdown (regex based, good for zhihu markup)
function html2md(h) {
  if (!h) return ''
  let s = String(h)
  s = s.replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, (_, c) => '\n```\n' + decode(c).trim() + '\n```\n')
  for (let i = 6; i >= 1; i--) {
    s = s.replace(new RegExp('<h' + i + '[^>]*>([\\s\\S]*?)<\\/h' + i + '>', 'gi'), (_, x) => '\n' + '#'.repeat(i) + ' ' + inner(x) + '\n')
  }
  s = s.replace(/<li[^>]*>/g, '\n- ').replace(/<\/li>/g, '')
  s = s.replace(/<p[^>]*>/g, '\n').replace(/<\/p>/g, '')
  s = s.replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<blockquote[^>]*>/g, '\n> ').replace(/<\/blockquote>/g, '\n')
  s = s.replace(/<\/?(?:ul|ol|section|figure|figcaption)[^>]*>/gi, '\n')
  s = s.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, u, tx) => '[' + inner(tx) + '](' + decodeEntities(u) + ')')
  s = s.replace(/<(?:strong|b)[^>]*>/gi, '**').replace(/<\/(?:strong|b)>/gi, '**')
  s = s.replace(/<(?:em|i)[^>]*>/gi, '*').replace(/<\/(?:em|i)>/gi, '*')
  s = s.replace(/<code[^>]*>/gi, '`').replace(/<\/code>/gi, '`')
  s = s.replace(/<img[^>]*?src="([^"]*)"[^>]*alt="([^"]*)"[^>]*\/?>/gi, '\n![$2]($1)\n')
  s = s.replace(/<img[^>]*?src="([^"]*)"[^>]*\/?>/gi, '\n![]($1)\n')
  s = s.replace(/<[^>]+>/g, '')
  s = decodeEntities(s)
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
function inner(x) { return decodeEntities(String(x).replace(/<[^>]+>/g, '')).trim() }
function decodeEntities(x) {
  return String(x).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&raquo;/g, '»').replace(/&laquo;/g, '«')
}

async function cmdContent() {
  const links = JSON.parse(readFileSync(LINKS_FILE, 'utf8'))
  const prog = loadProg()
  const total = links.length
  const onlyId = process.env.ONLY_ID
  let idx = 0
  for (const it of links) {
    idx++
    if (onlyId && it.id !== onlyId) continue
    const key = it.id
    if (prog.done[key] || existsSync(join(BODY_DIR, key + '.json'))) continue
    if (prog.failed.includes(key)) continue
    try {
      const r = await fetchOne(it)
      const body = { id: it.id, title: r.title || it.title, author: r.author || '躬行客', vote: r.vote || it.voteup, comment: r.comment || it.comment, excerpt: it.excerpt, url: it.url, md: html2md(r.content) }
      writeFileSync(join(BODY_DIR, key + '.json'), JSON.stringify(body))
      prog.done[key] = true
      console.log(`[${idx}/${total}] OK ${key} ${(body.title || '').slice(0, 30)} (${body.md.length} chars)`)
    } catch (e) {
      prog.failed.push(key)
      console.log(`[${idx}/${total}] FAIL ${key} ${e.message.slice(0, 100)}`)
    }
    saveProg(prog)
    if (idx % 3 === 0 || idx === total) console.log(`  ...progress done=${Object.keys(prog.done).length} fail=${prog.failed.length}`)
    await sleep(1500 + Math.floor(Math.random() * 1200))
  }
  console.log('content finished done=', Object.keys(prog.done).length, 'failed=', prog.failed.length)
}

function cmdStats() {
  if (!existsSync(LINKS_FILE)) { console.log('no links'); return }
  const links = JSON.parse(readFileSync(LINKS_FILE, 'utf8'))
  const bod = readdirSync(BODY_DIR)
  console.log('links:', links.length, '| bodies saved:', bod.length)
}

async function main() {
  const phase = process.argv[2]
  await connect()
  if (!sessionId) throw new Error('no session')
  if (phase === 'probe') await probe()
  else if (phase === 'links') await cmdLinks()
  else if (phase === 'links1') await cmdLinks1()
  else if (phase === 'cc') await cmdCc()
  else if (phase === 'colprobe') await colProbe()
  else if (phase === 'columns') await cmdColumns()
  else if (phase === 'content') await cmdContent()
  else if (phase === 'stats') cmdStats()
  else console.error('usage: probe|links|cc|content|stats')
  process.exit(0)
}

main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })