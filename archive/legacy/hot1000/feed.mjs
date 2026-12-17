#!/usr/bin/env node
/**
 * feed.mjs — 知乎首页信息流：不断滑动，采集 voteup_count > THRESHOLD 的内容，取 TARGET 篇去重。
 * 关键做法：不解析 DOM 文本（赞同数是四舍五入的"1.2 万"），而是在页面里**劫持 fetch/XHR**，
 *          直接读 recommend 接口 JSON 里的精确 voteup_count。
 * 用法: BH_WS=ws://... node scripts/feed.mjs [TARGET] [THRESHOLD]
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'

const ROOT = dirname(dirname(new URL(import.meta.url).pathname))
const TARGET_N = parseInt(process.argv[2] || '100', 10)
const THRESHOLD = parseInt(process.argv[3] || '1000', 10)
if (!process.env.BH_WS) { console.error('缺少 BH_WS'); process.exit(2) }
mkdirSync(join(ROOT, 'links'), { recursive: true })

const ws = new WebSocket(process.env.BH_WS)
let id = 1; const pending = new Map()
function cmd(method, params = {}, sid) { const i = id++; return new Promise((res, rej) => { pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, ...(sid ? { sessionId: sid } : {}) })) }) }
ws.onmessage = (e) => { let m; try { m = JSON.parse(String(e.data)) } catch { return }; if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function ev(x, sid) { const r = await cmd('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }, sid); if (r.exceptionDetails) throw new Error(String((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text)); return r.result.value }

// 在页面加载前注入：记录所有 /api/v4/ 响应体
const HOOK = `
(() => {
  if (window.__cap) return;
  window.__cap = [];
  const push = (u, txt) => { try { if (!/\\/api\\/v4\\//.test(u)) return; window.__cap.push({ u, t: txt }); } catch {} };
  const of = window.fetch;
  window.fetch = function (...a) {
    const u = typeof a[0] === 'string' ? a[0] : (a[0] && a[0].url) || '';
    return of.apply(this, a).then((r) => { try { r.clone().text().then((t) => push(u, t)).catch(() => {}) } catch {} return r })
  };
  const oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__u = u; return oo.apply(this, arguments) };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', () => { try { push(this.__u || '', this.responseText) } catch {} });
    return os.apply(this, arguments)
  };
})();`

const WORKTAB = join(ROOT, 'links/worktab_target.json')
let sid
async function connect() {
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  const targets = ((await cmd('Target.getTargets')).targetInfos) || []
  let saved = null; try { saved = JSON.parse(readFileSync(WORKTAB, 'utf8')).targetId } catch {}
  let tab = targets.find((t) => t.type === 'page' && t.targetId === saved)
  if (!tab) {
    const any = targets.find((t) => t.type === 'page')
    const bctx = ((await cmd('Target.getTargetInfo', { targetId: any.targetId })).targetInfo || {}).browserContextId
    tab = await cmd('Target.createTarget', { url: 'about:blank', browserContextId: bctx, background: true })
    writeFileSync(WORKTAB, JSON.stringify({ targetId: tab.targetId, at: Date.now() }))
    console.log('[worktab] created', (tab.targetId || '').slice(0, 16))
  }
  sid = (await cmd('Target.attachToTarget', { targetId: tab.targetId, flatten: true })).sessionId
  await cmd('Page.enable', {}, sid); await cmd('Runtime.enable', {}, sid)
  await cmd('Page.addScriptToEvaluateOnNewDocument', { source: HOOK }, sid)
  await cmd('Page.navigate', { url: 'https://www.zhihu.com/' }, sid)
  await sleep(6000)
}

/** 从捕获的 JSON 里抽取内容条目 */
function harvest(caps) {
  const out = []
  for (const { u, t } of caps) {
    if (!/feed|recommend|topstory|search|hot|explore/i.test(u)) continue
    let j; try { j = JSON.parse(t) } catch { continue }
    const arr = Array.isArray(j.data) ? j.data : Array.isArray(j) ? j : []
    for (const it of arr) {
      const tg = it.target || it.object || it
      const type = tg.type || it.type
      if (!tg || !tg.id) continue
      if (!['answer', 'article'].includes(type)) continue          // 跳过视频/想法
      const title = (tg.title || (tg.question && tg.question.title) || '').trim()
      if (!title) continue
      out.push({
        id: tg.id, type,
        title,
        voteup: Number(tg.voteup_count || tg.voteupCount || 0),
        comment: Number(tg.comment_count || 0),
        url: tg.url || (type === 'answer'
          ? `https://www.zhihu.com/question/${(tg.question || {}).id}/answer/${tg.id}`
          : `https://zhuanlan.zhihu.com/p/${tg.id}`),
        author: (tg.author && tg.author.name) || '',
        created: tg.created_time || tg.created || 0,
        updated: tg.updated_time || tg.updated || 0,
      })
    }
  }
  return out
}

async function main() {
  await connect()
  const wantLoginProbe = await ev(`(async()=>{ try{ const r=await fetch('https://www.zhihu.com/api/v4/me',{credentials:'include'}); const j=await r.json(); return (j&&j.name)?('ok:'+j.name):('anon:'+r.status) }catch(e){ return 'err' } })()`, sid)
  console.log('登录态:', wantLoginProbe)
  if (String(wantLoginProbe).startsWith('anon')) { console.error('未登录 → 无法取信息流，请先在浏览器登录知乎'); process.exit(3) }

  const byKey = new Map()
  let rounds = 0, stagnant = 0
  const MAX_ROUNDS = parseInt(process.env.MAX_ROUNDS || '1200', 10)
  while (rounds < MAX_ROUNDS) {
    rounds++
    // 滑动：每次滚一屏多一点，并周期性回滚一点触发懒加载
    await ev(`(async()=>{ window.scrollBy(0, 1400 + Math.random()*600); return [window.scrollY, document.body.scrollHeight] })()`, sid).catch(() => {})
    await sleep(900 + Math.random() * 500)
    let caps = []
    try { caps = await ev(`window.__cap.splice(0, window.__cap.length)`, sid) } catch {}
    const hits = harvest(caps || [])
    let added = 0
    for (const h of hits) {
      const k = h.type + ':' + h.id
      if (byKey.has(k)) continue
      if (!(h.voteup > THRESHOLD)) continue
      byKey.set(k, h); added++
    }
    if (rounds % 10 === 0 || added) {
      console.log(`  轮 ${rounds}: 捕获 ${(caps || []).length} 响应, 新增 ${added}, 累计 ${byKey.size}/${TARGET_N}`)
    }
    if (byKey.size >= TARGET_N) break
    stagnant = added ? 0 : stagnant + 1
    if (stagnant > 120) { console.log('  连续 120 轮无新增，停止（信息流可能已到底或推荐重复）'); break }
  }

  const all = [...byKey.values()]
  // 按点赞降序取前 TARGET_N（保证"超过阈值"且质量最高的 100 篇）
  all.sort((a, b) => b.voteup - a.voteup)
  const picked = all.slice(0, TARGET_N)
  writeFileSync(join(ROOT, 'links/articles.json'), JSON.stringify(picked, null, 1))
  writeFileSync(join(ROOT, 'links/feed_all.json'), JSON.stringify(all, null, 1))
  const types = {}; picked.forEach((x) => { types[x.type] = (types[x.type] || 0) + 1 })
  console.log(`DONE 轮数 ${rounds}: 命中(>${THRESHOLD}) ${all.length} 条 → 取 ${picked.length} 篇 ${JSON.stringify(types)}`)
  console.log('点赞区间:', picked.length ? `${picked[picked.length - 1].voteup} ~ ${picked[0].voteup}` : '-')
  process.exit(0)
}
main().catch((e) => { console.error('FATAL', e.message.slice(0, 300)); process.exit(1) })