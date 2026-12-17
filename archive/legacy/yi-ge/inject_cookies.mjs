#!/usr/bin/env node
/**
 * Inject harvested zhihu cookies into the automation Chrome (CDP).
 * Usage: node inject_cookies.mjs <httpDevtoolsBase> <cookiesJson>
 */
import { readFileSync } from 'node:fs'

const BASE = process.argv[2]
const COOKIES = process.argv[3]
if (!BASE || !COOKIES) { console.error('usage: node inject_cookies.mjs <httpBase> <cookiesJson>'); process.exit(2) }
const version = await (await fetch(`${BASE}/json/version`)).json()
const wsUrl = version.webSocketDebuggerUrl
console.log('automation ws:', wsUrl)

const ws = new WebSocket(wsUrl)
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
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })

// a page on the right origin context
const t = await cmd('Target.createTarget', { url: 'https://www.zhihu.com', background: true })
const { sessionId } = await cmd('Target.attachToTarget', { targetId: t.targetId, flatten: true })
await cmd('Network.enable', {}, sessionId)
await cmd('Page.enable', {}, sessionId)

const cookies = JSON.parse(readFileSync(COOKIES, 'utf8'))
let ok = 0, fail = 0
for (const c of cookies) {
  const params = {
    name: c.name, value: c.value,
    url: c.domain.startsWith('.') ? `https://www${c.domain}/` : `https://${c.domain}/`,
    httpOnly: !!c.httpOnly, secure: true, sameSite: c.sameSite === 'NoRestriction' ? 'None' : undefined,
    expires: (c.expiresExpirationDate || 0),
  }
  const r = await cmd('Network.setCookie', params, sessionId)
  if (r && r.success) ok++; else { fail++; console.log('fail set', c.name) }
}
console.log('set cookies ok:', ok, 'fail:', fail)
// navigate the tab to zhihu homepage and check login
await cmd('Page.navigate', { url: 'https://www.zhihu.com' }, sessionId)
await new Promise((r) => setTimeout(r, 5000))
const check = await cmd('Runtime.evaluate', {
  expression: "JSON.stringify({u:location.href, zc0: document.cookie.includes('z_c0='), loginBtn:[...document.querySelectorAll('button')].map(b=>b.textContent.trim()).filter(t=>t==='登录').length})",
  returnByValue: true,
}, sessionId)
console.log('CHECK:', check.result.value)
process.exit(0)