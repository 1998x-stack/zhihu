#!/usr/bin/env node
/**
 * _gap_sweep.mjs — exhaustive offset-by-1 sweep of the member articles API to find
 * every id it can emit, plus direct article-total probes. Writes links/gap_found.json.
 * Usage: BH_WS=... node _gap_sweep.mjs
 */
import { writeFileSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const WS_URL = process.env.BH_WS
if (!WS_URL) { console.error('set BH_WS'); process.exit(2) }
const TOK = 'yi-ge-sha-zi-38-98'
const OUT = join(ROOT, 'links', 'gap_found.json')

const ws = new WebSocket(WS_URL)
let nextId = 1
const pending = new Map()
function cmd(method, params = {}, sessionId) {
  const id = nextId++
  return new Promise((res, rej) => { pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })) })
}
ws.onmessage = (ev) => { let m; try { m = JSON.parse(String(ev.data)) } catch { return }; if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) } }
function ev(expression, sessionId) { return cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId).then((r) => { if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description); return r.result.value }) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let sessionId
async function connect(landing = 'https://www.zhihu.com/people/yi-ge-sha-zi-38-98/posts') {
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  const targets = ((await cmd('Target.getTargets')).targetInfos) || []
  const zh = targets.find((t) => t.type === 'page' && (t.url || '').includes('zhihu.com') && !(t.url || '').includes('/signin'))
  const ti = await cmd('Target.getTargetInfo', { targetId: zh.targetId })
  const bctx = ((ti.targetInfo) || {}).browserContextId
  const t = await cmd('Target.createTarget', { url: 'https://www.zhihu.com/', browserContextId: bctx, background: true })
  const { sessionId: sid } = await cmd('Target.attachToTarget', { targetId: t.targetId, flatten: true })
  sessionId = sid
  await cmd('Network.enable', {}, sid); await cmd('Page.enable', {}, sid)
  await sleep(3500)
}
async function apiCount(u) {
  const res = await ev(`(async()=>{const R=await fetch(${JSON.stringify('https://www.zhihu.com'+u)},{credentials:'include'});const T=await R.text();let J=null;try{J=JSON.parse(T)}catch(e){}return JSON.stringify({st:R.status,J})})()`, sessionId)
  return JSON.parse(res)
}
async function main() {
  await connect()
  const union = new Map()
  let totals = null
  let endOffset = -1
  for (let off = 0; off <= 265; off++) {
    const { st, J } = JSON.parse(await api(U(off)))
    if (st === 200 && J && J.data) {
      totals = (J.paging && J.paging.totals) || totals
      for (const x of J.data) union.set(String(x.id), (x.title || '').slice(0, 40))
      if (J.paging && J.paging.is_end) { endOffset = off }
    } else {
      // stop on error after tail
      if (st !== 200) { console.log('non-200 @', off, JSON.stringify(J && J.error).slice(0, 80)) }
    }
    if (off % 20 === 0) console.log('o', off, 'union', union.size, 'totals', totals)
    await sleep(120)
  }
  // also try sort variants + host variant at a few offsets
  for (const u of [
    `/api/v4/members/${TOK}/articles?include=content&limit=20&offset=0&sort=created`,
    `https://api.zhihu.com/members/${TOK}/articles?limit=20&offset=0`,
  ]) {
    const { st, J } = u.startsWith('http') ? await apiHost(u) : JSON.parse(await api(u))
    if (J && J.data) for (const x of J.data) union.set(String(x.id), (x.title || '').slice(0, 40))
    console.log('extra source', u.slice(0, 50), 'st', st, 'n', (J && J.data || []).length)
  }
  const have = new Set(JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8')).map((x) => String(x.id)))
  const missing = [...union.keys()].filter((k) => !have.has(k))
  writeFileSync(OUT, JSON.stringify({ union: [...union].map(([k, t]) => ({ id: k, title: t })), missing }, null, 2))
  console.log('UNION ids:', union.size, '| vs 205 -> ADDITIONAL:', missing.length)
  console.log('ADDITIONAL:', JSON.stringify(missing.slice(0, 80)))
  process.exit(0)
}
function U(off) { return `/api/v4/members/${TOK}/articles?include=content&limit=1&offset=${off}` }
async function api(u) { const r = await ev(`(async()=>{const R=await fetch(${JSON.stringify('https://www.zhihu.com'+u)},{credentials:'include'});const T=await R.text();let J=null;try{J=JSON.parse(T)}catch(e){}return JSON.stringify({st:R.status,J})})()`, sessionId); return r }
async function apiHost(u) { const r = await ev(`(async()=>{const R=await fetch(${JSON.stringify(u)},{credentials:'include'});const T=await R.text();let J=null;try{J=JSON.parse(T)}catch(e){}return JSON.stringify({st:R.status,J})})()`, sessionId); return r }
main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })