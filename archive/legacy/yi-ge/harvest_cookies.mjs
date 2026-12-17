#!/usr/bin/env node
/**
 * Harvest zhihu.com cookies from the logged-in real Chrome (one-shot),
 * write them as a JSON file so the automation Chrome can take over.
 * Usage: node harvest_cookies.mjs <browserWsUrl> <outFile>
 */
import { writeFileSync } from 'node:fs'

const WS_URL = process.argv[2]
const OUT = process.argv[3]
if (!WS_URL || !OUT) { console.error('usage: node harvest_cookies.mjs <wsUrl> <out>'); process.exit(2) }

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
  const m = JSON.parse(String(ev.data))
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id)
    pending.delete(m.id)
    m.error ? rej(new Error(m.error.message)) : res(m.result)
  }
}
async function main() {
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  const targets = (await cmd('Target.getTargets')).targetInfos || []
  // pick a logged-in zhihu page: url is www.zhihu.com and NOT /signin
  const zhou = targets.filter((t) => t.type === 'page' && (t.url || '').includes('zhihu.com'))
  console.log('zhihu pages:', zhou.map((t) => t.title.slice(0, 20) + ' ' + t.url.slice(0, 60)))
  const target = zhou.find((t) => !(t.url || '').includes('/signin'))
    || zhou.find((t) => (t.title || '').includes('首页'))
    || zhou[0]
  if (!target) { console.error('no zhihu page'); process.exit(3) }
  const { sessionId } = await cmd('Target.attachToTarget', { targetId: target.targetId, flatten: true })
  await cmd('Network.enable', {}, sessionId)
  const ck = (await cmd('Network.getAllCookies', {}, sessionId)).cookies || []
  const zhihu = ck.filter((c) => (c.domain || '').includes('zhihu.com'))
  console.log('total cookies:', ck.length, 'zhihu cookies:', zhihu.length)
  writeFileSync(OUT, JSON.stringify(zhihu, null, 2))
  console.log('saved ->', OUT)
  process.exit(0)
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1) })