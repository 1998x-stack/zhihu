// lib/apple.mjs — AppleScript 通道（复用用户已登录 Chrome，无需调试端口）
// 设计要点（每一条都来自实测踩坑）：
//   ① 一律「按 tab 序号定向执行」，绝不用 active tab（否则 JS 会打到用户当前页面）
//   ② 执行前断言目标是知乎 tab 且 visible（隐藏 tab 被节流 → 懒加载不发请求）
//   ③ 不能 await Promise → jsAsync = 全局变量 + 轮询
import { execFile } from 'node:child_process'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function osa(args, timeoutMs = 120000) {
  return new Promise((res, rej) => {
    execFile('osascript', args, { timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024 }, (e, so, se) => {
      if (e) return rej(new Error(String(se || e.message).trim().slice(0, 300)))
      res(String(so))
    })
  })
}

/** 在指定 tab 执行 JS（同步返回；Promise 不会 await） */
export function jsInTab(n, js, timeoutMs) {
  return osa(['-e', 'on run argv', '-e', 'set n to (item 1 of argv) as integer', '-e', 'set js to item 2 of argv',
    '-e', 'tell application "Google Chrome" to return execute tab n of front window javascript js',
    '-e', 'end run', String(n), js], timeoutMs)
}

/** 列标签页（含活动序号） */
export async function tabs() {
  const out = await osa(['-e', `tell application "Google Chrome" to tell front window
set s to ""
repeat with i from 1 to count of tabs
set s to s & i & "\\t" & (URL of tab i) & "\\n"
end repeat
return s & "ACTIVE=" & (active tab index)
end tell`])
  const lines = String(out).split('\n').filter(Boolean)
  const active = Number((lines.find((l) => l.startsWith('ACTIVE=')) || '').split('=')[1] || 0)
  const list = lines.filter((l) => !l.startsWith('ACTIVE=')).map((l) => {
    const i = l.indexOf('\t')
    return { n: Number(l.slice(0, i)), url: l.slice(i + 1) }
  })
  return { list, active }
}

/** AppleScript 的 JS 执行开关是否已开（对应错误码 12 = turned off） */
export async function jsReady() {
  try {
    const v = String(await jsInTab(1, '1+1', 20000)).trim()
    return v === '2'
  } catch { return false }
}

/** 自动点亮 View → Developer → Allow JavaScript from Apple Events（幂等） */
export async function enableJsChannel() {
  if (await jsReady()) return 'already-on'
  await osa(['-e', 'tell application "Google Chrome" to activate'])
  await sleep(600)
  const script = (verb) => ['-e', `tell application "System Events" to tell process "Google Chrome"
click menu bar item "View" of menu bar 1
delay 0.8
click menu item "Developer" of menu 1 of menu bar item "View" of menu bar 1
delay 0.9
set mi to menu item "Allow JavaScript from Apple Events" of menu 1 of menu item "Developer" of menu 1 of menu bar item "View" of menu bar 1
${verb}
key code 53
delay 0.2
key code 53
end tell`]
  await osa(script('perform action "AXPress" of mi'))
  await sleep(800)
  return (await jsReady()) ? 'turned-on' : 'failed'
}

/** 找到（或新建）知乎 tab，并激活 + 断言可见 */
export async function ensureTab(matchRe, opts = {}) {
  const createUrl = opts.createUrl || null
  let t = await tabs()
  let hit = t.list.find((x) => matchRe.test(x.url))
  if (!hit) {
    if (!createUrl) throw new Error('没有匹配的标签页，且未提供 createUrl')
    await osa(['-e', `tell application "Google Chrome" to tell front window
make new tab at end of tabs with properties {URL:"${createUrl}"}
set active tab index to count of tabs
return count of tabs
end tell`])
    await sleep(opts.afterCreateWait || 4000)
    t = await tabs()
    hit = t.list.find((x) => matchRe.test(x.url))
    if (!hit) throw new Error('新建标签页失败')
  }
  if (t.active !== hit.n) {
    await osa(['-e', `tell application "Google Chrome" to set active tab index of front window to ${hit.n}`])
    await sleep(1200)
  }
  // 尽力把窗口前置（tab 活动但窗口被遮挡时 visibilityState 仍是 hidden）
  let vis = String(await jsInTab(hit.n, 'document.visibilityState')).trim()
  if (vis !== 'visible') {
    await osa(['-e', 'tell application "Google Chrome" to activate']).catch(() => {})
    await sleep(900)
    vis = String(await jsInTab(hit.n, 'document.visibilityState')).trim()
  }
  // 注意：可见性只影响「滚动触发的懒加载」，不影响 fetch 抓正文 —— 断言交给需要的命令自己加
  return { n: hit.n, visible: vis === 'visible' }
}

/**
 * 异步 JS 求值（唯一实现）：AppleScript 不能 await Promise，CDP 侧也统一走同一语义。
 * 表达式可以返回 Promise，结果写入 window.__v；超时抛错而不是返回 TIMEOUT 字符串。
 */
export async function execAsync(n, js, { tries = 80, gap = 350 } = {}) {
  await jsInTab(n, `window.__v = null; (async () => { try { window.__v = { ok: 1, v: await (${js}) } } catch (e) { window.__v = { ok: 0, e: String(e) } } })(); 'started'`)
  for (let i = 0; i < tries; i++) {
    await sleep(gap)
    const raw = String(await jsInTab(n, 'JSON.stringify(window.__v)')).trim()
    let o
    try { o = JSON.parse(raw) } catch { continue }
    if (o && typeof o === 'object') {
      if (o.ok) return o.v
      throw new Error(String(o.e).slice(0, 300))
    }
  }
  throw new Error('execAsync 超时（' + tries * gap + 'ms 内无结果）')
}

/**
 * 登录态探测：返回 {ok, name, raw}
 * 必须走 execAsync（唯一的异步实现）。这里曾经调用一个从未定义过的 jsAsync，并自己拼 window.__v ——
 * 即 ⑯ 修完留下的孤儿副本，任何人一旦调用就是 ReferenceError。
 */
export async function loginState(n) {
  const v = await execAsync(n, `fetch('https://www.zhihu.com/api/v4/me',{credentials:'include'})
    .then(function(r){ return r.ok ? r.json() : { __status: r.status } })
    .then(function(j){ return (j && j.name) ? ('LOGIN:' + j.name) : ('ANON:' + ((j && j.__status) || '')) })`, { tries: 25, gap: 500 })
  const s = String(v)
  return { ok: s.startsWith('LOGIN:'), name: s.replace('LOGIN:', ''), raw: s }
}