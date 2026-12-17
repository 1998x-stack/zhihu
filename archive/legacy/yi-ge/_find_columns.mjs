#!/usr/bin/env node
/**
 * _find_columns.mjs — discover the author's columns (专栏) and enumerate their
 * article ids, so we can compare against the 205 and fetch any missing ones.
 * Usage: BH_WS=... node _find_columns.mjs
 */
import { writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const WS_URL = process.env.BH_WS
if (!WS_URL) { console.error('set BH_WS'); process.exit(2) }
const TOK = 'yi-ge-sha-zi-38-98'

const ws = new WebSocket(WS_URL)
let nextId = 1
const pending = new Map()
function cmd(method, params = {}, sid) { const id = nextId++; return new Promise((res, rej) => { pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) })) }) }
ws.onmessage = (ev) => { let m; try { m = JSON.parse(String(ev.data)) } catch { return }; if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) } }
function ev(expression, sid) { return cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sid).then((r) => { if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || 'js'); return r.result.value }) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let sessionId
async function connect(url) {
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  const targets = ((await cmd('Target.getTargets')).targetInfos) || []
  const zh = targets.find((t) => t.type === 'page' && (t.url || '').includes('zhihu.com') && !(t.url || '').includes('/signin'))
  const ti = await cmd('Target.getTargetInfo', { targetId: zh.targetId })
  const bctx = ((ti.targetInfo) || {}).browserContextId
  const t = await cmd('Target.createTarget', { url, browserContextId: bctx, background: true })
  const { sessionId: sid } = await cmd('Target.attachToTarget', { targetId: t.targetId, flatten: true })
  sessionId = sid
  await cmd('Network.enable', {}, sid); await cmd('Page.enable', {}, sid)
  await sleep(5000)
}
async function dump() {
  return ev(`(()=>{
    const a=[...document.querySelectorAll('a')];
    const cols = a.map(x=>x.href||'').filter(h=>/\\/column\\//.test(h));
    const zhs = a.map(x=>x.href||'').filter(h=>/zhuanlan\\.zhihu\\.com\\/[^p]/.test(h));
    const items = a.map(x=>x.href||'').filter(h=>/zhuanlan\\.zhihu\\.com\\/p\\/\\d+/.test(h));
    return JSON.stringify({u:location.href, cols:cols.slice(0,30), zhs:zhs.slice(0,30), items:items.slice(0,10), body:document.body.innerText.slice(0,300)});
  })()`, sessionId)
}
async function main() {
  await connect('https://www.zhihu.com/people/yi-ge-sha-zi-38-98/columns')
  await sleep(3000)
  console.log('== attempt /columns ==')
  console.log(await dump())
  // click the 专栏 tab if present
  await ev(`(() => { const el=[...document.querySelectorAll('div,li,a,span,button')].find(e => e.textContent && e.textContent.trim()==='专栏'); if(el){ el.click(); return 'clicked' } return 'notfound' })()`, sessionId).catch(()=>{})
  await sleep(3500)
  console.log('== after click 专栏 ==')
  console.log(await dump())
  process.exit(0)
}
main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })