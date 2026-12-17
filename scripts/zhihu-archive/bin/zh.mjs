#!/usr/bin/env node
/**
 * zh.mjs — 唯一入口。一条命令做一件事，全部可重复执行（幂等/断点续传）。
 *   node bin/zh.mjs preflight          # 自检：探测可用通道、登录态，给出下一步（不再靠用户猜）
 *   node bin/zh.mjs links              # 枚举（column/org/person 走 API；feed 走滚动 + DOM）
 *   node bin/zh.mjs content            # 抓全文（回答批量 API / 文章页面导航），带图存 md
 *   node bin/zh.mjs classify [--write] # 分类审计（must/boost/deny 三级），--write 落 series.json
 *   node bin/zh.mjs build              # 出 PDF（封面→可点目录→正文，图内嵌）
 *   node bin/zh.mjs verify             # 断言式验收
 *   node bin/zh.mjs all                # links → content → classify → build → verify
 *   node bin/zh.mjs status             # 一眼看进度（用户问"进展如何"时先跑这个）
 * 配置：项目根 job.json（见 templates/job.example.json）
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { osa, jsInTab, tabs, jsReady, enableJsChannel, ensureTab, tabs as allTabs, sleep, execAsync as appleExecAsync } from '../lib/apple.mjs'
import { audit, toSeries } from '../lib/classify.mjs'
import { buildSeries } from '../lib/pdf.mjs'
import { heartbeat, verifyProject } from '../lib/report.mjs'
import { zh2md } from '../lib/md.mjs'

const KIT = dirname(dirname(fileURLToPath(import.meta.url)))
const argv = process.argv.slice(2)
const cmd = argv[0] || 'status'
const flag = (n) => argv.includes(n)

// ---------------- 配置 ----------------
const cfgPath = process.env.JOB || resolve(process.cwd(), 'job.json')
if (!existsSync(cfgPath)) { console.error(`缺少配置 ${cfgPath}（可从 ${KIT}/templates/job.example.json 复制）`); process.exit(2) }
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
cfg.root = resolve(dirname(cfgPath), cfg.root || '.')
// images 必须是 embed|links：拼错不许静默退回内嵌（与 source 的『未知 source』同一条原则）
if (cfg.images && !['embed', 'links'].includes(cfg.images)) {
  console.error('未知 images 模式: ' + JSON.stringify(cfg.images) + '（支持 embed / links）')
  process.exit(2)
}
for (const d of ['links', 'tmp_body']) mkdirSync(join(cfg.root, d), { recursive: true })
const CH_FILE = join(cfg.root, 'links/channel.json')
const log = (...a) => console.log(...a)
// 原子写：先写 .tmp 再 rename。中断只会留下 .tmp，不会留下半截 JSON 把后续所有命令的 JSON.parse 弄崩
function writeJsonSafe(target, obj, indent = 1) {
  const tmp = target + '.tmp-' + process.pid
  writeFileSync(tmp, JSON.stringify(obj, null, indent))
  renameSync(tmp, target)
}

// ---------------- 通道抽象（apple / cdp 共用一套 start+poll 语义） ----------------
function makeChannel(kind, impl) {
  return {
    kind,
    async exec(js) { return String(await impl.exec(js)).replace(/\n$/, '') },
    /** 异步 JS：AppleScript 不能 await Promise，CDP 也统一用"全局变量 + 轮询"，两端行为一致 */
    async execAsync(js, { tries = 80, gap = 350 } = {}) {
      await impl.exec(`window.__v = null; (async () => { try { window.__v = { ok: 1, v: await (${js}) } } catch (e) { window.__v = { ok: 0, e: String(e) } } })(); 'started'`)
      for (let i = 0; i < tries; i++) {
        await sleep(gap)
        const raw = await impl.exec('JSON.stringify(window.__v)')
        try {
          const o = JSON.parse(raw)
          if (o && typeof o === 'object') { if (o.ok) return o.v; throw new Error(o.e) }
        } catch (e) { if (e && e.message && !/JSON/.test(e.message)) throw e }
      }
      throw new Error('execAsync 超时')
    },
    goto: (url) => impl.goto(url),
  }
}

async function detectCdp() {
  const cands = []
  if (process.env.BH_WS) cands.push(process.env.BH_WS)
  try {
    const r = await fetch('http://127.0.0.1:9222/json/version', { signal: AbortSignal.timeout(1500) })
    const j = await r.json()
    if (j.webSocketDebuggerUrl) cands.push(j.webSocketDebuggerUrl)
  } catch {}
  for (const wsUrl of cands) {
    try {
      const ws = new WebSocket(wsUrl)
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; setTimeout(() => rej(new Error('ws timeout')), 3000) })
      let id = 1; const pend = new Map()
      ws.onmessage = (e) => { let m; try { m = JSON.parse(String(e.data)) } catch { return }; if (m.id && pend.has(m.id)) { const { r, j } = pend.get(m.id); pend.delete(m.id); m.error ? j(new Error(m.error.message)) : r(m.result) } }
      const cmd2 = (method, params = {}, sid) => { const i = id++; return new Promise((r, j) => { pend.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params, ...(sid ? { sessionId: sid } : {}) })) }) }
      const tl = (await cmd2('Target.getTargets')).targetInfos || []
      // 共用 random page target 会把用户的标签页导航走（违反不变量 3）：优先知乎页，其次新开一个
      const pages = tl.filter((t) => t.type === 'page')
      const page = pages.find((t) => /zhihu\.com/.test(t.url)) || pages[0]
      if (!page) throw new Error('no page')
      log(pages.some((t) => /zhihu\.com/.test(t.url)) ? '  CDP 目标: 已有知乎标签页' : '  ⚠ CDP 目标: 无知乎标签页，将使用 ' + pages[0].url.slice(0, 40))
      const sid = (await cmd2('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId
      const exec = async (js) => {
        const r = await cmd2('Runtime.evaluate', { expression: js, returnByValue: true }, sid)
        if (r.exceptionDetails) throw new Error(String((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text))
        return r.result.value === undefined ? '' : r.result.value
      }
      const goto = async (url) => { await cmd2('Page.navigate', { url }, sid); await sleep(3500) }
      return makeChannel('cdp', { exec, goto })
    } catch {}
  }
  return null
}

async function detectApple({ createUrl } = {}) {
  if (!(await jsReady())) { const r = await enableJsChannel(); log(`  AppleScript JS 开关: ${r}`) }
  if (!(await jsReady())) return null
  const { n, visible } = await ensureTab(/zhihu\.com/, { createUrl: createUrl || 'https://www.zhihu.com/' })
  const exec = (js) => jsInTab(n, js)
  const goto = async (url) => { await osa(['-e', `tell application "Google Chrome" to set URL of tab ${n} of front window to "${url}"`]); await sleep(3500) }
  // execAsync 复用 lib/apple.mjs 的唯一实现；CDP 侧走同一 start+poll 语义
  const ch = makeChannel('apple', { exec, goto })
  ch.execAsync = (js, opts) => appleExecAsync(n, js, opts)
  ch.tabIndex = n; ch.visible = visible
  return ch
}

async function channel({ fresh = false } = {}) {
  // 仅测试用：ZH_CHANNEL_FIXTURE 指向一个 {"body":<execAsync 的返回值>} 的 JSON，
  // 让 self-test 能在不碰浏览器、不碰网络的前提下跑真实命令路径（否则 html 模式这类分支永远没夹具）。
  if (process.env.ZH_CHANNEL_FIXTURE) {
    const fx = JSON.parse(readFileSync(process.env.ZH_CHANNEL_FIXTURE, 'utf8'))
    log('⚠ 夹具通道（ZH_CHANNEL_FIXTURE）：不接触浏览器，仅供自测')
    return { kind: 'fixture', tabIndex: 0, visible: true,
      async exec() { return '' },
      async goto() {},
      async execAsync() { return fx.body },
    }
  }
  if (!fresh && existsSync(CH_FILE)) {
    const c = JSON.parse(readFileSync(CH_FILE, 'utf8'))
    if (c.mode === 'cdp') { const ch = await detectCdp(); if (ch) return ch }
    if (c.mode === 'apple') { const ch = await detectApple({ createUrl: cfg.feedUrl }); if (ch) return ch }
  }
  const cdp = await detectCdp()
  if (cdp) { writeFileSync(CH_FILE, JSON.stringify({ mode: 'cdp', at: Date.now() })); return cdp }
  const ap = await detectApple({ createUrl: cfg.feedUrl })
  if (ap) { writeFileSync(CH_FILE, JSON.stringify({ mode: 'apple', at: Date.now() })); return ap }
  throw new Error('无可用通道：CDP 端口不可用且 AppleScript JS 未开启')
}

// ---------------- preflight ----------------
async function preflight() {
  log(`== 自检 · ${cfg.title || '(未命名)'} ==`)
  log(`项目根: ${cfg.root}`)
  const t = await allTabs().catch(() => null)
  log(`Chrome: ${t ? `窗口标签 ${t.list.length} 个，活动 #${t.active}` : '⚠ 未运行或未授权 AppleScript'}`)
  const zhTabs = t ? t.list.filter((x) => /zhihu\.com/.test(x.url)) : []
  log(`知乎标签页: ${zhTabs.length ? zhTabs.map((x) => '#' + x.n).join(',') : '无（会自动新建）'}`)
  const cdpOk = await detectCdp()
  log(`CDP 通道: ${cdpOk ? '✅ 可用' : '❌ 不可用（Chrome 136+ 默认 profile 禁调试端口；TCC 阻止读取 Cookie）'}`)
  const jsOn = await jsReady().catch(() => false)
  log(`AppleScript JS: ${jsOn ? '✅ 已开启' : '⏳ 未开启（可用 zh preflight 自动点亮）'}`)

  let ch = null
  try { ch = await channel({ fresh: true }) } catch (e) { ch = null }
  if (!ch) {
    log('\n❌ 无可用通道（不会建议你重启浏览器 —— 那会毁掉当前会话）')
    log('   处置顺序：')
    log('   1) 在 Chrome 里打开 https://www.zhihu.com/ 并确认已登录')
    log('   2) 菜单 View → Developer → ☑ Allow JavaScript from Apple Events')
    log('   3) 重新运行: node bin/zh.mjs preflight')
    log('   若必须用调试端口，请你自己决定是否用独立 --user-data-dir 启动（等于重新登录），本工具不代为执行。')
    process.exit(3)
  }
  log(`\n选用通道: ${ch.kind === 'cdp' ? 'CDP（调试端口）' : 'AppleScript（复用你已登录的窗口）'}`)
  const me = await ch.execAsync(`fetch('https://www.zhihu.com/api/v4/me',{credentials:'include'}).then(r=>r.json()).then(j=>j&&j.name?('LOGIN:'+j.name):'ANON')`, { tries: 30, gap: 500 }).catch((e) => 'ERR:' + e.message)
  log(`登录态: ${String(me).startsWith('LOGIN:') ? '✅ ' + String(me).slice(6) : '❌ ' + me}`)
  if (!String(me).startsWith('LOGIN:')) { log('\n请在该 Chrome 窗口里登录知乎后再跑一次。'); process.exit(3) }
  log(`\n下一步: node bin/zh.mjs links`)
}

// ---------------- links ----------------
const FEED_EXTRACT = () => `(function(){
  var out=[], TH=${cfg.threshold || 1000};
  function num(txt){ var m=(txt||'').replace(/\\s+/g,'').match(/赞同([0-9.,]+)(万)?/); if(!m) return 0;
    var v=parseFloat(m[1].replace(/,/g,'')); if(m[2]) v*=10000; return Math.round(v); }
  var cards=document.querySelectorAll('.ContentItem');
  for(var i=0;i<cards.length;i++){ var c=cards[i], ta=c.querySelector('.ContentItem-title a'); if(!ta) continue;
    var v=num(c.innerText||''); if(!(v>TH)) continue;
    var href=ta.href||'', idm=href.match(/\\/answer\\/(\\d+)/), pm=href.match(/\\/p\\/(\\d+)/);
    if(!idm && !pm) continue; var au=c.querySelector('.AuthorInfo-name');
    out.push({ id: idm?idm[1]:pm[1], type: idm?'answer':'article', title:(ta.innerText||'').trim(),
      url:href.split('?')[0], voteup:v, author: au?(au.innerText||'').trim():'' });
  }
  return JSON.stringify({ n:cards.length, y:Math.round(window.scrollY), h:document.documentElement.scrollHeight, items:out });
})()`

async function cmdLinks() {
  const ch = await channel()
  const limit = cfg.limit || 100
  const hb = heartbeat(`枚举(${cfg.source})`, 4000)
  const byId = new Map()
  let totals = 0, rawSeen = 0, reachedEnd = true
  if (cfg.source === 'feed') {
    await ch.goto(cfg.feedUrl || 'https://www.zhihu.com/')
    if (ch.visible === false) log('  ⚠ Chrome 窗口不在前台：滚动懒加载可能被节流；若命中长期为 0，请把窗口切到前台')
    let stagnant = 0, lastY = -1
    for (let round = 1; round <= 400 && byId.size < limit; round++) {
      let o = {}
      try { o = JSON.parse(await ch.exec(FEED_EXTRACT())) } catch {}
      for (const it of (o.items || [])) { const k = it.type + ':' + it.id; if (!byId.has(k)) byId.set(k, it) }
      hb.set('轮', round); hb.set('命中', byId.size)
      hb.set('卡片', o.n || 0)
      stagnant = (o.y === lastY) ? stagnant + 1 : 0
      lastY = o.y || -1
      const step = stagnant > 6 ? -600 : Math.round(1400 + Math.random() * 900)
      await ch.exec(`window.scrollBy(0, ${step}); 'ok'`).catch(() => {})
      await sleep(1000)
      if (round === 12 && byId.size === 0) throw new Error('滚动 12 轮零命中：Chrome 窗口不在前台被节流，请把窗口切到前台后重跑')
    }
  } else {
    // 分页器：同一套逻辑服务专栏与个人主页
    const push = (tg, ty) => {
      const id = tg.id; if (!id) return
      const title = (tg.title || (tg.question && tg.question.title) || '').trim()
      if (!title) return
      const k = ty + ':' + id
      if (byId.has(k)) return
      byId.set(k, { id, type: ty, title, url: pageUrlOf(ty, tg, id),
        voteup: tg.voteup_count || 0, author: (tg.author && tg.author.name) || '', created: tg.created_time || tg.created || 0 })
    }
    const pageAll = async (buildUrl, pick) => {
      let offset = 0, localEnd = false
      for (let guard = 0; guard < 200; guard++) {
        const j = await ch.execAsync(`fetch(${JSON.stringify(buildUrl(offset))},{credentials:'include'}).then(r=>r.ok?r.json():null)`)
        if (offset === 0 && j && j.paging && typeof j.paging.totals === 'number') totals += j.paging.totals
        const data = (j && j.data) || []
        if (!data.length) { localEnd = true; break }
        rawSeen += data.length
        for (const x of data) pick(x)
        hb.set('页', guard + 1); hb.set('条目', byId.size)
        if (j.paging && j.paging.is_end) { localEnd = true; break }
        if (byId.size >= limit * 3) { reachedEnd = false; break }
        // 偏移量优先取端点自报的下一页；退回 data.length 会让重复条目把 offset 拖慢（实测 5000+ 语料会假性截断）
        const next = j && j.paging && j.paging.next
        const nextOffset = next ? Number((String(next).match(/offset=(\d+)/) || [])[1]) : NaN
        offset = Number.isFinite(nextOffset) && nextOffset > offset ? nextOffset : offset + data.length
      }
      if (!localEnd) reachedEnd = false
    }
    if (cfg.source === 'column') {
      // 必须用 /items：/articles 会漏掉专栏里的回答型条目（实测 72 → 71 唯一）
      await pageAll((o) => `https://www.zhihu.com/api/v4/columns/${cfg.target}/items?limit=20&offset=${o}`,
        (x) => { const tg = x.target || x; const ty = tg.type || 'article'; if (ty === 'answer' || ty === 'article') push(tg, ty) })
    } else if (cfg.source === 'member') {
      // 个人主页：/articles 只认 url_token（hex id 会 404），/answers 认 id —— 两个端点各藏一半
      const prof = await ch.execAsync(`fetch('https://www.zhihu.com/api/v4/members/${cfg.target}?include=name,url_token',{credentials:'include'}).then(r=>r.ok?r.json():null)`)
      const token = (prof && prof.url_token) || cfg.target
      log(`个人主页: ${(prof && prof.name) || '?'} (token=${token})`)
      await pageAll((o) => `https://www.zhihu.com/api/v4/members/${cfg.target}/answers?limit=20&offset=${o}&sort_by=created`,
        (x) => push(x, 'answer'))
      await pageAll((o) => `https://www.zhihu.com/api/v4/members/${token}/articles?limit=20&offset=${o}`,
        (x) => push(x, 'article'))
    } else {
      throw new Error(`未知 source: "${cfg.source}"（支持 feed / column / member）`)
    }
  }
  hb.stop()
  const collected = byId.size
  const all = [...byId.values()].sort((a, b) => (b.voteup || 0) - (a.voteup || 0)).slice(0, limit)
  const endpointTotals = (typeof totals !== 'undefined' && totals) ? totals : 0
  const meta = {
    source: cfg.source, target: cfg.target || cfg.feedUrl || '',
    collected, kept: all.length, limit,
    totals: endpointTotals,
    rawSeen: typeof rawSeen === 'number' ? rawSeen : undefined,
    reachedEnd: typeof reachedEnd === 'boolean' ? reachedEnd : undefined,
    duplicates: (typeof rawSeen === 'number') ? Math.max(0, rawSeen - collected) : 0,
    // 截断的判据是"没翻到底"，不是"总数 > 归档数"（端点会把翻页重复计入 totals）
    truncated: (typeof reachedEnd === 'boolean' ? !reachedEnd : false) || (endpointTotals > 0 && collected < endpointTotals && typeof rawSeen === 'number' && rawSeen < endpointTotals),
    sampled: cfg.source === 'feed',
    at: Date.now(),
  }
  writeJsonSafe(join(cfg.root, 'links/enumerate_meta.json'), meta, 1)
  if (meta.duplicates) log(`ℹ 分页返回 ${meta.rawSeen} 条，去重后 ${collected} 条（端点 totals=${endpointTotals}，差 ${meta.duplicates} 条为翻页重复）`)
  if (meta.truncated) log(`⚠ 未翻到底：端点自报 ${endpointTotals || '?'} 条，只归档 ${all.length} 条（limit=${limit}）—— 调大 limit 后重跑 links`)
  else if (collected > limit) log(`ℹ 采集 ${collected} 条后按赞数取前 ${all.length} 条（feed 无总数可证，按抽样处理）`)
  if (collected > limit) log(`⚠ 枚举到 ${collected} 条，按 limit=${limit} 只保留赞数最高的 ${all.length} 条（要全量请把 limit 调到 ${collected} 以上）`)
  writeFileSync(join(cfg.root, 'links/articles.json'), JSON.stringify(all, null, 1))
  const types = {}; all.forEach((x) => { types[x.type] = (types[x.type] || 0) + 1 })
  log(`写入 links/articles.json：${all.length} 条 ${JSON.stringify(types)}${all[0] && all[0].voteup ? ` · 赞数 ${fmt(all[all.length - 1].voteup)}~${fmt(all[0].voteup)}` : ''}`)
  log(`下一步: node bin/zh.mjs content`)
}
const fmt = (n) => Number(n || 0).toLocaleString('en-US')

// 「原文链接」必须是人能打开的页面，绝不能是 /api/v4/...（member/column 列表接口回的 tg.url 正是 API 端点，
// 曾导致 281 篇 soulflare 归档的 PDF 里 281 个原文链接全是 API URL，点开 403）。
const API_URL_RE = /\/api\/v4\//
const PAGE_URL_RE = /zhihu\.com\/(question\/\d+\/answer\/\d+|p\/\d+)/
function pageUrlOf(ty, tg, id) {
  const u = String((tg && tg.url) || '')
  if (u && !API_URL_RE.test(u) && PAGE_URL_RE.test(u)) return u.split('?')[0]
  if (ty === 'answer') {
    const qid = (tg && tg.question && tg.question.id) || ''
    return qid ? `https://www.zhihu.com/question/${qid}/answer/${id}` : `https://www.zhihu.com/answer/${id}`
  }
  return `https://zhuanlan.zhihu.com/p/${id}`
}

// ---------------- content ----------------
async function cmdContent() {
  const ch = await channel()
  const arts = JSON.parse(readFileSync(join(cfg.root, 'links/articles.json'), 'utf8'))
  const PROG = join(cfg.root, 'links/progress.json')
  const prog = (() => { try { return JSON.parse(readFileSync(PROG, 'utf8')) } catch { return {} } })()
  const todo = arts.filter((a) => !prog[a.id])
  const answers = todo.filter((a) => a.type === 'answer')
  const articles = todo.filter((a) => a.type === 'article')
  log(`待抓 ${todo.length}（回答 ${answers.length} / 文章 ${articles.length}）`)
  const hb = heartbeat('content', 4000)
  const gapMs = Math.max(0, Number(cfg.contentGap != null ? cfg.contentGap : 1200))
  const fails = []
  // 限流计数器：html 模式（③）和逐篇兜底（②）共用 —— 必须在这里声明。
  // 曾经声明在 ② 处，而 ③ 先执行 → 一进 html 模式就 ReferenceError: Cannot access 'blockedRun' before initialization。
  let blocked = 0, okCount = 0, blockedRun = 0
  // 两条通道的 403 形状不同：html/API 兜底返回 { err: 403 }，逐篇 API 返回 { e: 403 } —— 统一判定
  const isBlocked = (o) => !!o && (o.err === 403 || o.err === 429 || o.e === 403 || o.e === 429)
  // ③ HTML 模式：知乎 API 在约 150 次调用后会返回 403 code 10003（实测），
  //    而答案页 HTML 仍 200，且 js-initialData 里带 content + voteupCount（列表 API 缺赞数）
  if (String(cfg.contentMode || '') === 'html') {
    const artsAll = JSON.parse(readFileSync(join(cfg.root, 'links/articles.json'), 'utf8'))
    // html 通道只会 fetch /answer/<id>：文章型条目拿不到正文（实测恒 noanswer），
    // 所以这里只处理回答，文章留给本函数后半段的文章循环，绝不能在这里 return 掉整轮。
    const pendingArticles = artsAll.filter((a) => a.type === 'article' && !prog[a.id])
    const need = artsAll.filter((a) => a.type !== 'article' && (!prog[a.id] || !a.voteup))
    log(`HTML 模式：需补 ${need.length} 篇回答${pendingArticles.length ? `（另有 ${pendingArticles.length} 篇文章稍后走文章通道）` : ''}`)
    let done = 0
    for (const it of need) {
      const js = `fetch('https://www.zhihu.com/answer/${it.id}', { credentials: 'include' })
        .then(function (r) { return r.ok ? r.text() : { __status: r.status } })
        .then(function (t) {
          if (typeof t !== 'string') return { err: t.__status }
          var i = t.indexOf('id="js-initialData"');
          if (i < 0) return { err: 'noinitial' };
          var a1 = t.indexOf('>', i) + 1, a2 = t.indexOf('</script>', a1);
          var j = JSON.parse(t.slice(a1, a2));
          var st = j.initialState || {};
          var answers = (st.entities && st.entities.answers) || {};
          var keys = Object.keys(answers);
          if (!keys.length) return { err: 'noanswer' };
          var a = answers[keys[0]];
          var qs = (st.entities && st.entities.questions) || {};
          var q = qs[a.question && a.question.id] || {};
          return { id: a.id, t: q.title || '', au: (a.author && a.author.name) || '', v: a.voteupCount || 0, cr: a.createdTime || 0, c: (a.content || '').slice(0, 900000) };
        })`
      let one = null, guard = 0
      while (guard < 5) {
        guard++
        try { one = await ch.execAsync(js, { tries: 40, gap: 400 }) } catch (e) { one = null }
        if (one && one.c) break
        if (one && one.err === 404) break
        if (one && (one.err === 403 || one.err === 429)) {
          // HTML 通道被限流 → 试 API 通道（含 voteup_count）
          const api = await ch.execAsync(`fetch('https://www.zhihu.com/api/v4/answers/${it.id}?include=content',{credentials:'include'})
            .then(function(r){ return r.ok ? r.json().then(function(j){ return j && j.content ? { id:itId, t:(j.question&&j.question.title)||'', au:(j.author&&j.author.name)||'', v:j.voteup_count||0, cr:j.created_time||0, c:j.content.slice(0,900000) } : null }) : null })
            .replace('itId', JSON.stringify(String(it.id)))`, { tries: 20, gap: 400 }).catch(() => null)
          if (api && api.c) { one = api; break }
        }
        const wait = Math.min(45000, 8000 * guard)
        hb.set('重试等待' + Math.round(wait / 1000) + 's', done)
        await sleep(wait)
      }
      if (isBlocked(one)) blockedRun++
      else if (one && one.c) blockedRun = 0
      if (blockedRun >= 3) {
        log(`\n❌ 连续 ${blockedRun} 条被限流（403）—— 已中止，避免把冷却时间越拖越长。`)
        log('   处置：静默等 8–10 分钟后重跑本命令（progress.json 会续抓）；或把 contentMode 改为 "api" 走另一条通道。')
        writeJsonSafe(PROG, prog, 0)
        hb.stop(`被限流中止 · 已抓 ${Object.keys(prog).length}/${arts.length}`)
        process.exit(6)
      }
      if (!one || !one.c) { fails.push(it.id); hb.set('失败', fails.length); await sleep(gapMs); continue }
      writeFileSync(join(cfg.root, 'tmp_body', it.id + '.json'), JSON.stringify({
        id: it.id, type: it.type || 'answer', title: (one.t || it.title || '').trim(), author: one.au || '',
        url: it.url, voteup: one.v || it.voteup || 0, created: one.cr || 0, md: zh2md(one.c),
      }, null, 1), 'utf8')
      it.voteup = one.v || it.voteup || 0
      if (one.t) it.title = one.t
      prog[it.id] = 1
      done++
      if (done % 10 === 0) {
        writeJsonSafe(PROG, prog, 0)
        writeJsonSafe(join(cfg.root, 'links/articles.json'), artsAll, 1)
      }
      hb.set('回答', done)
      await sleep(gapMs)
      const every = Number(cfg.contentRestEvery || 30), restMs = Number(cfg.contentRestMs || 45000)
      if (every > 0 && done % every === 0 && done) {
        hb.set('休息' + Math.round(restMs / 1000) + 's', done)
        await sleep(restMs)
      }
    }
    writeJsonSafe(PROG, prog, 0)
    writeJsonSafe(join(cfg.root, 'links/articles.json'), artsAll, 1)
    hb.stop()
    if (fails.length) log(`⚠ 失败 ${fails.length} 条: ${fails.slice(0, 8).join(',')}（重跑本命令会续抓）`)
    if (!pendingArticles.length) { log('下一步: node bin/zh.mjs classify --write'); return }
    log(`→ 落到文章通道：${pendingArticles.length} 篇`)
    // 不 return：继续走下面的文章抓取循环
  }

  const bodyOf = (j) => (j && j.content)
    ? { t: (j.question && j.question.title) || j.title || '', a: (j.author && j.author.name) || '', cr: j.created_time || 0, c: j.content.slice(0, 900000) }
    : null
  const writeBody = (it, one) => {
    writeFileSync(join(cfg.root, 'tmp_body', it.id + '.json'), JSON.stringify({
      id: it.id, type: it.type || 'answer', title: (one.t || it.title || '').trim(), author: one.a || '',
      url: it.url, voteup: one.v || it.voteup || 0, created: one.cr || 0, md: zh2md(one.c),
    }, null, 1), 'utf8')
    if (one.v) it.voteup = one.v
    prog[it.id] = 1
  }

  // ① 批量补齐：列表接口支持 include=content，正文先留在页面 window.__c，再逐篇本地读回
  //    网络请求量 ÷20（实测 281 篇逐篇抓 → 约 130 次后触发 403 code 10003 限流）
  // 批量预取（默认关闭）：把正文留在页面 window.__c 再逐条读回，实测在当前 Chrome/AppleScript 组合下
  // 页面端 Promise 未能填充缓存（每次都是「页面缓存丢失」），因此不作为默认路径。仅在 cfg.bulkContent === true 时尝试。
  if (cfg.bulkContent === true && (cfg.source === 'member' || cfg.source === 'column') && answers.some((a) => !prog[a.id])) {
    let offset = 0, page = 0
    while (page < 40) {
      page++
      const url = cfg.source === 'member'
        ? `https://www.zhihu.com/api/v4/members/${cfg.target}/answers?limit=20&offset=${offset}&include=content`
        : `https://www.zhihu.com/api/v4/columns/${cfg.target}/items?limit=20&offset=${offset}&include=content`
      const js = `window.__meta = null; window.__c = {};
        fetch(${JSON.stringify(url)}, { credentials: 'include' }).then(function(r){ return r.ok ? r.json() : { e: r.status } }).then(function(j){
          if (j && j.e) { window.__meta = { e: j.e }; return }
          (j.data || []).forEach(function(x){ var c = x.content || (x.target && x.target.content) || '';
            window.__c[x.id] = { t: (x.question && x.question.title) || x.title || '', a: (x.author && x.author.name) || '', cr: x.created_time || 0, c: c.slice(0, 900000) } });
          window.__meta = { end: !!(j.paging && j.paging.is_end), n: (j.data || []).length };
        }).catch(function(){ window.__meta = { e: -1 } });
        'started'`
      let meta = null
      for (let g = 0; g < 7; g++) {
        await ch.exec(js)
        for (let t = 0; t < 60; t++) {
          await sleep(400)
          try { meta = JSON.parse(await ch.exec('JSON.stringify(window.__meta || null)')) } catch { meta = null }
          if (meta && (meta.n !== undefined || meta.e !== undefined)) break
          meta = null
        }
        if (meta && !meta.e) break
        const wait = Math.min(60000, 15000 * (g + 1))
        hb.set('限流等待' + Math.round(wait / 1000) + 's', Object.keys(prog).length)
        await sleep(wait)
      }
      if (!meta || meta.e || !meta.n) break
      let misses = 0
      for (const it of answers) {
        if (prog[it.id]) continue
        let one = null
        for (let w = 0; w < 12 && !one; w++) {
          try { one = await ch.execAsync(`(window.__c && window.__c['${it.id}']) || null`, { tries: 20, gap: 250 }) } catch (e) { one = null }
          if (!one) await sleep(500)
        }
        if (!one || !one.c) { if (++misses > 6) { log('页面缓存丢失，批量中止'); break } continue }
        misses = 0
        writeBody(it, one)
        await ch.exec(`delete window.__c['${it.id}']`).catch(() => {})
      }
      hb.set('回答', Object.keys(prog).length)
      writeJsonSafe(PROG, prog, 0)
      if (meta.end) break
      offset += meta.n
    }
  }

  // ② 逐篇兜底（批量拿不到时）
  const still = answers.filter((a) => !prog[a.id])
  if (still.length) log(`批量未覆盖 ${still.length} 篇，转逐篇`)
  const t0 = Date.now()
  // blocked / okCount 已在函数顶部声明（html 模式共用），此处不再重复声明
  for (let i = 0; i < still.length; i++) {
    const it = still[i]
    let one = null
    for (let g = 0; g < 6; g++) {
      try {
        one = await ch.execAsync(`fetch('https://www.zhihu.com/api/v4/answers/${it.id}?include=content',{credentials:'include'})
          .then(function(r){ return r.ok ? r.json().then(function(j){ return (j && j.content) ? { t:(j.question&&j.question.title)||'', a:(j.author&&j.author.name)||'', cr:j.created_time||0, v:j.voteup_count||0, c:j.content.slice(0,900000) } : null }) : { e: r.status } })`, { tries: 40, gap: 400 })
      } catch (e) { one = null }
      if (one && one.c) break
      if (one && (one.e === 403 || one.e === 429)) {
        const wait = Math.min(60000, 15000 * (g + 1))
        hb.set('限流等待' + Math.round(wait / 1000) + 's', Object.keys(prog).length)
        await sleep(wait)
        continue
      }
      break
    }
    // 逐篇路径此前没有 fail-fast：连撞 3 次 403 会按 15/30/45/60s 阶梯逐条磨，把冷却时间越拖越长
    if (isBlocked(one)) blockedRun++
    else if (one && one.c) blockedRun = 0
    if (blockedRun >= 3) {
      log(`\n❌ 连续 ${blockedRun} 条被限流（403）—— 已中止（逐篇路径）。`)
      log('   处置：静默等 8–10 分钟后重跑本命令（progress.json 会续抓）；或把 contentMode 改为 "html" 走另一条通道。')
      writeJsonSafe(PROG, prog, 0)
      hb.stop(`被限流中止 · 已抓 ${Object.keys(prog).length}/${arts.length}`)
      process.exit(6)
    }
    if (!one || !one.c) { fails.push(it.id); hb.set('失败', fails.length); await sleep(gapMs); continue }
    if (one.e) blocked++
    writeBody(it, one)
    okCount++
    if ((i + 1) % 5 === 0) writeJsonSafe(PROG, prog, 0)
    const elapsed = (Date.now() - t0) / 1000
    const perItem = elapsed / Math.max(1, i + 1)
    const left = Math.max(0, still.length - (i + 1))
    const eta = left ? Math.round((perItem * left) / 60) + 'm' : '0'
    hb.set(`回答 ${Object.keys(prog).length}/${arts.length} · 本轮 ${okCount}/${still.length} · ETA ${eta}${blocked ? ' · 限流' + blocked : ''}`, Object.keys(prog).length)
    await sleep(gapMs)
  }
  writeJsonSafe(PROG, prog, 0)
  writeFileSync(join(cfg.root, 'links/content_stats.json'), JSON.stringify({
    mode: String(cfg.contentMode || 'api'), gapMs, restEvery: Number(cfg.contentRestEvery || 0), restMs: Number(cfg.contentRestMs || 0),
    thisRun: { ok: okCount, fails: fails.length, blocked, seconds: Math.round((Date.now() - t0) / 1000), perItemMs: okCount ? Math.round((Date.now() - t0) / okCount) : 0 },
    total: Object.keys(prog).length, at: Date.now(),
  }, null, 1))
  for (const it of articles) {
    await ch.goto(`https://zhuanlan.zhihu.com/p/${it.id}`)
    let ok2 = null
    for (let t = 0; t < 25; t++) {
      await sleep(700)
      const r = await ch.exec(`(function(){var c=document.querySelector('.Post-RichTextContainer')||document.querySelector('.RichText');var h=document.querySelector('.Post-Title')||document.querySelector('h1');return JSON.stringify({ok:!!c,len:c?c.innerHTML.length:0,title:h?(h.innerText||'').trim():''})})()`).catch(() => '')
      try { ok2 = JSON.parse(r) } catch { ok2 = null }
      if (ok2 && ok2.ok && ok2.len > 50) break
    }
    if (!ok2 || !ok2.ok) { fails.push(it.id); continue }
    const html = await ch.execAsync(`Promise.resolve(document.querySelector('.Post-RichTextContainer,.RichText').innerHTML)`)
    writeFileSync(join(cfg.root, 'tmp_body', it.id + '.json'), JSON.stringify({
      id: it.id, type: 'article', title: ok2.title || it.title, author: '', url: it.url, voteup: it.voteup, created: 0, md: zh2md(html),
    }, null, 1), 'utf8')
    prog[it.id] = 1
    writeJsonSafe(PROG, prog, 0)
    hb.set('文章', articles.length)
  }
  hb.stop(`共 ${Object.keys(prog).length}/${arts.length}`)
  if (fails.length) log(`⚠ 失败 ${fails.length} 条: ${fails.slice(0, 8).join(',')}（重跑本命令会续抓）`)
  log(`下一步: node bin/zh.mjs classify --write`)
}

// ---------------- classify / build / verify / status ----------------
function cmdClassify() {
  const ei = argv.indexOf('--explain')
  if (ei >= 0) {
    const title = argv[ei + 1] || ''
    return import('../lib/classify.mjs').then(({ explain, buildMatcher }) => {
      const e = explain(title, cfg.volumes.map(buildMatcher))
      log('标题: ' + title)
      e.rows.filter((r) => r.score !== 0 || r.denied).forEach((r) => log(`  ${r.name.padEnd(12)} ${String(r.score).padStart(3)}  ${r.hits.join(', ') || (r.denied ? '〔deny〕' : '')}`))
      log(`→ 归属: ${e.pick}${e.tieRule ? '（平票规则: ' + e.tieRule + '）' : ''}`)
    })
  }
  const arts = JSON.parse(readFileSync(join(cfg.root, 'links/articles.json'), 'utf8'))
  // 正文证据：合并语料里大量标题无主题特征（「你越来越沉默的原因是什么？」），只看标题会把 1/3 丢进兜底
  const bodyOf = (a) => {
    try { return JSON.parse(readFileSync(join(cfg.root, 'tmp_body', a.id + '.json'), 'utf8')).md || '' } catch { return '' }
  }
  const a = audit(arts, cfg.volumes, bodyOf)
  log(`== 分类审计（${a.total} 篇，${cfg.volumes.length} 卷）==`)
  for (const b of a.perBucket) log(`  ${b.name.padEnd(12, ' ')} ${String(b.count).padStart(3)}  ${b.sample[0] ? '例: ' + b.sample[0] : ''}`)
  log(`  兜底「${a.fallbackName}」${a.fallback} 篇 = ${a.fallbackPct}% ${a.ok ? '✅' : '⚠ >10%，请补 boost 关键词'}`)
  if (a.ties.length) { log(`  ⚠ 平票 ${a.ties.length} 条（评分相同，靠规则裁决；建议加区分词）:`); a.ties.slice(0, 6).forEach((x) => log(`     ${x.tie.join(' / ')} ← ${x.title.slice(0, 30)}`)) }
  if (!a.ok) a.unmatched.slice(0, 20).forEach((t) => log('    未命中: ' + t.slice(0, 40)))
  if (flag('--write')) {
    // 不能写 || '全集'：空字符串必须能关掉"全集"卷，否则 17 卷的书会多印一册把整本重印一遍（约翻倍页数）
    const series = toSeries(arts, cfg.volumes, cfg.fullName, bodyOf)
    writeJsonSafe(join(cfg.root, 'links/series.json'), series, 1)
    log(`\n写入 links/series.json: ${series.map((s) => s.name + '=' + s.articles.length).join(' | ')}`)
    log(`下一步: node bin/zh.mjs build`)
  } else log(`\n（未写入）确认分布后执行: node bin/zh.mjs classify --write`)
}

async function cmdBuild() {
  let series = JSON.parse(readFileSync(join(cfg.root, 'links/series.json'), 'utf8'))
  // --only <名字子串>：只印指定卷（出样张、单卷返工时用，避免整本重印）
  const oi = argv.indexOf('--only')
  if (oi >= 0) {
    const want = String(argv[oi + 1] || '')
    // 记下原始卷号：buildSeries 用 __gi 决定文件名，否则 --only 会把 series-01.html 覆盖成别的卷
    const hit = series.map((s, i) => ({ ...s, __gi: i + 1 })).filter((s) => s.name.includes(want))
    if (!hit.length) { console.error('没有匹配的卷: ' + want + '（现有: ' + series.map((s) => s.name).join(' / ') + '）'); process.exit(2) }
    series = hit
    log('仅生成: ' + hit.map((s) => s.name).join(' / '))
  }
  const hb = heartbeat('build pdf', 5000)
  let nBuilt = 0
  const { built, skipped, total } = await buildSeries({
    root: cfg.root, series, theme: cfg.theme || 'blue', eyebrow: cfg.eyebrow || '文 章 合 集', fullCoverTitle: cfg.title, images: cfg.images || 'embed',
    onProgress: () => hb.set('册', ++nBuilt),
  })
  hb.stop()
  log(`生成 ${built.length} 册（${total} 篇）${skipped.length ? ' · 跳过: ' + skipped.join(',') : ''}`)
  log(`下一步: node bin/zh.mjs verify`)
}

function cmdDocs() {
  const arts = JSON.parse(readFileSync(join(cfg.root, 'links/articles.json'), 'utf8'))
  const ser = existsSync(join(cfg.root, 'links/series.json')) ? JSON.parse(readFileSync(join(cfg.root, 'links/series.json'), 'utf8')) : []
  const q = (s) => String(s == null ? '' : s).replace(/"/g, '""').replace(/\n/g, ' ')
  let csv = 'no,type,voteup,title,url\n'
  arts.forEach((a, i) => { csv += `${i + 1},${a.type || ''},${a.voteup || 0},"${q(a.title)}",${a.url || ''}\n` })
  writeFileSync(join(cfg.root, 'index.csv'), csv)
  const L = [`# ${cfg.title || '知乎归档'}`, '']
  if (cfg.source === 'feed') L.push(`来源：知乎首页信息流（${cfg.feedUrl}）持续滑动，筛选 **赞同 > ${cfg.threshold}**，取前 ${arts.length} 篇`, '')
  else L.push(`来源：知乎 ${cfg.source} = ${cfg.target}，共 ${arts.length} 篇`, '')
  {
    const vs = arts.map((a) => Number(a.voteup) || 0).filter((v) => v > 0).sort((a, b) => a - b)
    if (vs.length) L.push(`赞同区间：**${fmt(vs[0])} ~ ${fmt(vs[vs.length - 1])}**（${vs.length}/${arts.length} 篇有赞数）`, '')
  }
  L.push('## 分册', '', '| # | 册 | 篇数 |', '| --- | --- | --- |')
  ser.forEach((g, i) => L.push(`| ${String(i + 1).padStart(2, '0')} | ${g.name} | ${g.articles.length} |`))
  L.push('', '## 内容清单（按赞数降序）', '', '| # | 赞 | 标题 |', '| --- | --- | --- |')
  arts.forEach((a, i) => L.push(`| ${i + 1} | ${a.voteup ? fmt(a.voteup) : '-'} | ${String(a.title).replace(/\|/g, '\\|')} |`))
  L.push('', '## 产物', '- `tmp_body/<id>.json` — 正文 Markdown（图片按 job.json.images：embed 内嵌 / links 图注+链接）', '- `pdf/` — 总览 + 全集 + 分卷', '- `index.csv` — 全量索引', '', '版权归原作者所有，仅供个人学习整理。')
  writeFileSync(join(cfg.root, 'README.md'), L.join('\n'))
  log(`写入 README.md / index.csv（${arts.length} 篇，${ser.length} 册）`)
}

function cmdStatus() {
  const arts = existsSync(join(cfg.root, 'links/articles.json')) ? JSON.parse(readFileSync(join(cfg.root, 'links/articles.json'), 'utf8')) : []
  const body = existsSync(join(cfg.root, 'tmp_body')) ? readdirSync(join(cfg.root, 'tmp_body')).length : 0
  const ser = existsSync(join(cfg.root, 'links/series.json')) ? JSON.parse(readFileSync(join(cfg.root, 'links/series.json'), 'utf8')) : []
  const pdfs = existsSync(join(cfg.root, 'pdf')) ? readdirSync(join(cfg.root, 'pdf')).filter((f) => f.endsWith('.pdf')).length : 0
  log(`枚举 ${arts.length} · 正文 ${body} · 分卷 ${ser.length} · PDF ${pdfs}`)
  if (arts.length && body < arts.length) log(`→ 正文还差 ${arts.length - body} 篇：node bin/zh.mjs content`)
  else if (arts.length && !ser.length) log('→ 下一步: node bin/zh.mjs classify --write')
  else if (ser.length && !pdfs) log('→ 下一步: node bin/zh.mjs build')
  else if (pdfs) log('→ 下一步: node bin/zh.mjs verify')
}

async function cmdAll() {
  await cmdLinks()
  await cmdContent()
  // 兜底率超标时 all 不该替人决定：审计不过就停在这里，--force 才继续（SKILL §Tuning 的要求）
  {
    const arts = JSON.parse(readFileSync(join(cfg.root, 'links/articles.json'), 'utf8'))
    const bodyOf = (a) => { try { return JSON.parse(readFileSync(join(cfg.root, 'tmp_body', a.id + '.json'), 'utf8')).md || '' } catch { return '' } }
    const au = audit(arts, cfg.volumes, bodyOf)
    if (!au.ok && !flag('--force')) {
      log(`\n❌ 兜底「${au.fallbackName}」${au.fallback} 篇 = ${au.fallbackPct}%（>10%）—— 已停在分类前。`)
      log('   处置：调 job.json 的 must/boost，或正式把兜底卷命名成一个真实主题卷；确实要放行就加 --force。')
      process.exit(4)
    }
  }
  argv.push('--write'); cmdClassify()
  await cmdBuild()
  cmdDocs()
  const r = verifyProject(cfg.root, { images: cfg.images })
  process.exit(r.ok ? 0 : 1)
}


// ---------------- votes ----------------
// 回填赞数：列表接口不给 voteup_count，只能逐条取；API 轻量请求 → 403 时改走答案页 initialData
async function cmdVotes() {
  const P = join(cfg.root, 'links/articles.json')
  const arts = JSON.parse(readFileSync(P, 'utf8'))
  // 赞数的真源是 links/articles.json；正文副本（tmp_body）只是快照。
  // 回填只改清单、不改正文，会留下"清单有赞数、正文没有"的隐性脱钩 —— 任何人日后从正文重算都会丢赞数。
  const syncBodies = () => {
    let n = 0
    for (const a of arts) {
      if (!(Number(a.voteup) > 0)) continue
      const bp = join(cfg.root, 'tmp_body', a.id + '.json')
      if (!existsSync(bp)) continue
      try {
        const b = JSON.parse(readFileSync(bp, 'utf8'))
        if (Number(b.voteup) === Number(a.voteup)) continue
        b.voteup = Number(a.voteup)
        writeFileSync(bp, JSON.stringify(b, null, 1))
        n++
      } catch {}
    }
    log(`正文副本赞数同步：${n} 篇`)
    return n
  }
  if (flag('--sync')) { syncBodies(); log('（--sync 只做离线同步，不联网）'); return }
  const need = arts.filter((a) => !(a.voteup > 0))
  log(`需补赞数 ${need.length}/${arts.length}`)
  if (!need.length) { syncBodies(); log('全部已有赞数，无需回填'); return }
  const ch = await channel()
  const hb = heartbeat('votes', 4000)
  const gapMs = Math.max(800, Number(cfg.contentGap || 2500))
  let ok = 0, dead = 0
  // 必须显式 include=voteup_count：不带它时字段缺失，若把缺失当 0，会把 252 条真赞数全写成 0（实测踩过）
  const apiJs = (id) => `fetch('https://www.zhihu.com/api/v4/answers/${id}?include=voteup_count',{credentials:'include'})
    .then(function(r){ return r.ok ? r.json().then(function(j){ return (j && typeof j.voteup_count === 'number') ? { v: j.voteup_count } : { e: 'novote' } }) : { e: r.status } })`
  const htmlJs = (id) => `fetch('https://www.zhihu.com/answer/${id}',{credentials:'include'})
    .then(function(r){ return r.ok ? r.text() : { __s: r.status } })
    .then(function(t){
      if (typeof t !== 'string') return { e: t.__s };
      var i = t.indexOf('id="js-initialData"');
      if (i < 0) return { e: 'noinit' };
      var a1 = t.indexOf('>', i) + 1, a2 = t.indexOf('</script>', a1);
      var j = JSON.parse(t.slice(a1, a2));
      var box = (j.initialState && j.initialState.entities && j.initialState.entities.answers) || {};
      var k = Object.keys(box)[0];
      if (!k) return { e: 'empty' };
      return (typeof box[k].voteupCount === 'number') ? { v: box[k].voteupCount } : { e: 'novote' };
    })`
  // 文章型（zhuanlan）不在 answers 命名空间：拿 /api/v4/answers/<id> 只会拿到 404，
  // 三次之后又会被当成"赛道全 403"而 exit 6（实测误判）。文章赞数走 zhuanlan 文章页。
  const articleJs = (id) => `fetch('https://zhuanlan.zhihu.com/p/${id}',{credentials:'include'})
    .then(function(r){ return r.ok ? r.text() : { __s: r.status } })
    .then(function(t){
      if (typeof t !== 'string') return { e: t.__s };
      var m = t.match(/voteupCount\"?\s*:\s*(\d+)/);
      return m ? { v: Number(m[1]) } : { e: 'novote' };
    })`
  let articleSkipped = 0
  for (const a of need) {
    let v = null
    const chain = a.type === 'article' ? [articleJs(a.id)] : [apiJs(a.id), htmlJs(a.id)]
    for (const js of chain) {
      let r = null
      try { r = await ch.execAsync(js, { tries: 30, gap: 400 }) } catch (e) { r = null }
      if (r && typeof r.v === 'number') { v = r.v; break }
    }
    if (v === null && a.type === 'article') { articleSkipped++; continue }
    if (v === null) {
      dead++
      hb.set(`赛道全 403，已连续 ${dead} 次，等待 90s`)
      if (dead >= 3) {
        writeJsonSafe(P, arts, 1)
        hb.stop(`被限流中止 · 已回填 ${ok}/${need.length}`)
        log('   处置：等 8–10 分钟后重跑 node bin/zh.mjs votes（已回填的不再重复）')
        process.exit(6)
      }
      await sleep(90000)
      continue
    }
    dead = 0
    a.voteup = v
    ok++
    if (ok % 20 === 0) writeJsonSafe(P, arts, 1)
    hb.set(`赞数 ${ok}/${need.length} · 剩余 ${need.length - ok}`)
    await sleep(gapMs)
  }
  writeJsonSafe(P, arts, 1)
  if (articleSkipped) log(`⚠ ${articleSkipped} 篇文章型条目的赞数未取到（文章页结构变动时会发生），已跳过而非记为限流`)
  syncBodies()   // 回填只写清单时正文副本会与清单脱钩，收尾统一对齐
  hb.stop(`回填 ${ok} 条`)
  log('下一步: node bin/zh.mjs build && node bin/zh.mjs docs && node bin/zh.mjs verify')
}

// ---------------- urls ----------------
// 离线修复：把 articles.json / series.json 里残留的 /api/v4/... 原文链接改成可打开的页面链接。
// 不联网、不改正文、不动赞数，纯就地改写；老项目（链接已进 PDF）用它修完再重跑 build + docs。
function cmdUrls() {
  const AP = join(cfg.root, 'links/articles.json')
  const SP = join(cfg.root, 'links/series.json')
  const fix = (arr, tag) => {
    let n = 0
    for (const a of arr) {
      if (!a || !a.id) continue
      const before = String(a.url || '')
      if (before && !API_URL_RE.test(before)) continue
      a.url = pageUrlOf(a.type || 'answer', a, a.id)
      n++
    }
    console.log(`  ${tag}: 修复 ${n}/${arr.length} 条`)
    return n
  }
  const arts = JSON.parse(readFileSync(AP, 'utf8'))
  let n = fix(arts, 'links/articles.json')
  if (n) writeFileSync(AP, JSON.stringify(arts, null, 1))
  if (existsSync(SP)) {
    const series = JSON.parse(readFileSync(SP, 'utf8'))
    let m = 0
    for (const g of series) m += fix(g.articles || [], 'series → ' + g.name) && 1
    if (m) writeFileSync(SP, JSON.stringify(series, null, 1))
  }
  if (!n) log('无需修复（没有 /api/v4/ 形式的原文链接）')
  else log('已改写为页面链接；下一步: node bin/zh.mjs build  # 让 PDF 里的原文链接同步')
}

const table = {
  preflight,
  links: cmdLinks,
  content: cmdContent,
  classify: cmdClassify,
  build: cmdBuild,
  docs: cmdDocs,
  votes: cmdVotes,
  urls: cmdUrls,
  verify: () => { const r = verifyProject(cfg.root, { images: cfg.images }); process.exit(r.ok ? 0 : 1) },
  status: cmdStatus,
  all: cmdAll,
}
const fn = table[cmd]
if (!fn) { console.error('未知命令: ' + cmd + '\n可用: ' + Object.keys(table).join(' / ')); process.exit(2) }
Promise.resolve(fn()).then(() => { if (!['verify', 'all'].includes(cmd)) process.exit(0) }).catch((e) => { console.error('❌ ' + e.message); process.exit(1) })