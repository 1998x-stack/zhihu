#!/usr/bin/env node
/**
 * _check_posts_scroll.mjs — independently enumerate what the profile /posts page
 * ACTUALLY renders by scrolling to the bottom, collecting every article href.
 * Usage: BH_WS=... node _check_posts_scroll.mjs
 * Writes links/page_posts_visible.json = [{id,url}]
 */
import { writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const WS_URL = process.env.BH_WS
if (!WS_URL) { console.error('set BH_WS'); process.exit(2) }
const OUT = join(ROOT, 'links', 'page_posts_visible.json')
const PROF = 'https://www.zhihu.com/people/yi-ge-sha-zi-38-98/posts'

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
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) }
}
function ev(expression, sessionId) {
  return cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
    .then((r) => { if (r.exceptionDetails) throw new Error('JS'); return r.result.value })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let sessionId
async function connect() {
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  const targets = ((await cmd('Target.getTargets')).targetInfos) || []
  const zh = targets.filter((t) => t.type === 'page' && (t.url || '').includes('zhihu.com'))
  const logged = zh.find((t) => !(t.url || '').includes('/signin')) || zh[0]
  const ti = await cmd('Target.getTargetInfo', { targetId: logged.targetId })
  const bctx = ((ti.targetInfo) || {}).browserContextId
  const t = await cmd('Target.createTarget', { url: PROF, browserContextId: bctx, background: true })
  const { sessionId: sid } = await cmd('Target.attachToTarget', { targetId: t.targetId, flatten: true })
  sessionId = sid
  await cmd('Network.enable', {}, sid)
  await cmd('Page.enable', {}, sid)
  await sleep(6500)
  const st = await ev(`JSON.stringify({u:location.href, title:document.title})`, sid)
  console.log('[tab]', st)
}

async function main() {
  await connect()
  const SCAN = `(() => {
    const ids = new Set();
    document.querySelectorAll('a').forEach(a => {
      const h = (a.href || '');
      const m = h.match(/\/p\/(\\d+)/);
      if (m) ids.add(m[1]);
    });
    // also data-id attributes
    document.querySelectorAll('[data-id]').forEach(e => { const v=(e.getAttribute('data-id')||''); if(/^\\d{10,}$/.test(v)) ids.add(v) });
    return JSON.stringify({count: ids.size, ids: [...ids], y: window.scrollY, scrollH: document.documentElement.scrollHeight});
  })()`
  const seenAll = new Set()
  let stable = 0
  let maxH = 0
  for (let i = 0; i < 80; i++) {
    const r = JSON.parse(await ev(SCAN, sessionId))
    for (const id of r.ids) seenAll.add(id)
    console.log(`round ${i}: ids=${seenAll.size} y=${Math.round(r.y)} H=${r.scrollH} stable=${stable}`)
    await ev(`window.scrollTo(0, document.documentElement.scrollHeight)`, sessionId)
    await sleep(2600)
    const h = r.scrollH
    if (h === maxH) {
      stable++
      if (stable >= 4) break
    } else { stable = 0; maxH = h }
  }
  const items = [...seenAll].map((id) => ({ id, url: `https://zhuanlan.zhihu.com/p/${id}` }))
  writeFileSync(OUT, JSON.stringify(items, null, 2))
  console.log('PAGE VISIBLE UNIQUE /p/ ids:', items.length, '->', OUT)
  process.exit(0)
}
main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })