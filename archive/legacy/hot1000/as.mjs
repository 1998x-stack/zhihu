// as.mjs — 在 Chrome 当前活动 tab 里执行 JS（AppleScript 通道，复用登录态，无需调试端口）
import { execFile } from 'node:child_process'
const SCRIPT = [
  'on run argv',
  'set js to item 1 of argv',
  'tell application "Google Chrome"',
  'return execute active tab of front window javascript js',
  'end tell',
  'end run',
]
export function runJS(js, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const args = []
    for (const line of SCRIPT) args.push('-e', line)
    args.push(js)
    execFile('osascript', args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).slice(0, 300)))
      resolve(String(stdout).replace(/\n$/, ''))
    })
  })
}
export function osa(script, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-e', script], { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message).slice(0, 300)))
      resolve(String(stdout).replace(/\n$/, ''))
    })
  })
}
