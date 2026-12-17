#!/usr/bin/env node
/** login_wait.mjs — 把调试窗口带到前台并打开登录页，轮询登录态（扫码后自动返回成功） */
const ws = new WebSocket(process.env.BH_WS)
let id = 1; const pending = new Map()
function cmd(m, p = {}, s) { const i = id++; return new Promise((res, rej) => { pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method: m, params: p, ...(s ? { sessionId: s } : {}) })) }) }
ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function ev(x, s) { const r = await cmd('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }, s); if (r.exceptionDetails) throw new Error(String((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text)); return r.result.value }

;(async () => {
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  const ts = ((await cmd('Target.getTargets')).targetInfos || []).filter((t) => t.type === 'page' && !t.url.startsWith('chrome-extension'))
  const tab = ts[0]
  if (!tab) { console.error('没有可用的页面标签'); process.exit(1) }
  const sid = (await cmd('Target.attachToTarget', { targetId: tab.targetId, flatten: true })).sessionId
  await cmd('Page.enable', {}, sid)
  await cmd('Target.activateTarget', { targetId: tab.targetId })
  const st = await ev(`(async()=>{ try{ const r=await fetch('https://www.zhihu.com/api/v4/me',{credentials:'include'}); const j=await r.json(); return j&&j.name ? 'LOGIN:'+j.name : 'ANON' }catch(e){ return 'ERR' } })()`, sid).catch(() => 'ERR')
  if (String(st).startsWith('LOGIN:')) { console.log('已登录:', st.slice(6)); process.exit(0) }
  await cmd('Page.navigate', { url: 'https://www.zhihu.com/signin' }, sid)
  console.log('请在打开的窗口里用手机扫码登录知乎（等待中，最多 10 分钟）…')
  for (let i = 0; i < 200; i++) {
    await sleep(3000)
    const s2 = await ev(`(async()=>{ try{ const r=await fetch('https://www.zhihu.com/api/v4/me',{credentials:'include'}); const j=await r.json(); return j&&j.name ? 'LOGIN:'+j.name : 'ANON' }catch(e){ return 'ERR' } })()`, sid).catch(() => 'ERR')
    if (String(s2).startsWith('LOGIN:')) { console.log('✅ 登录成功:', s2.slice(6)); process.exit(0) }
    if (i % 10 === 9) console.log('  仍在等待…', (i + 1) * 3, 's')
  }
  console.error('超时未登录'); process.exit(2)
})().catch((e) => { console.error('FATAL', e.message.slice(0, 200)); process.exit(1) })