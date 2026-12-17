#!/usr/bin/env node
/**
 * zhihu-collect.mjs — 抓取知乎用户 xie-ming-70-64 公开发布的全部内容（文章/专栏文章/回答/想法），
 * 按主题分类保存为 markdown，并输出 links/ 清单与进度（断点续跑）。
 *
 * 依赖：browser-panel 的 bridge（Chrome 9222 登录态）+ 知乎 tab 内同源 fetch。
 * 用法：
 *   node scripts/zhihu-collect.mjs links      阶段1 收集清单 → links/links.json
 *   node scripts/zhihu-collect.mjs content    阶段2 逐篇正文 → {category}/*.md
 *   node scripts/zhihu-collect.mjs stats      打印进度与分类统计
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const WS = process.env.BH_CDP_WS || 'ws://127.0.0.1:9222/devtools/browser/7ffbb3c5-cc22-4d0d-87fe-9c4935de3ea7'
const USER = 'xie-ming-70-64'
const BRIDGE = join(ROOT, '..', 'dsh-browser-panel', 'bridge', 'bridge.mjs')
const LINKS_FILE = join(ROOT, 'links', 'links.json')
const STATE_FILE = join(ROOT, 'links', 'progress.json')
const API = 'https://www.zhihu.com/api/v4'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const jitter = (base = 1400) => base + Math.floor(Math.random() * 1200)

// ---------------- bridge ----------------
let child = null
let ready = Promise.resolve(new Boolean(false))
let nextId = 0
const pending = new Map()

function boot() {
  if (child) { try { child.kill() } catch (e) {} }
  pending.forEach((p) => clearTimeout(p.t))
  pending.clear()
  child = spawn(process.execPath, [BRIDGE], {
    cwd: join(ROOT, '..', 'dsh-browser-panel'),
    env: { BH_CDP_WS: WS, BH_SHOTS_DIR: join(ROOT, 'shots') },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  ready = new Promise((resolve) => {
    let done = false
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity })
    rl.on('line', (line) => {
      const t = line.trim()
      if (!t) return
      let m
      try { m = JSON.parse(t) } catch (e) { return }
      if (!done && (m.event === 'ready' || m.event === 'connect-failed' || m.event === 'closed')) {
        done = true
        resolve(m.event === 'ready')
      }
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id)
        pending.delete(m.id)
        clearTimeout(p.t)
        m.ok ? p.ok(m.result) : p.fail(new Error(m.error || 'bridge error'))
      }
    })
    rl.on('close', () => { if (!done) { done = true; resolve(false) } })
  })
}

function callRaw(cmd, params = {}, timeout = 60000) {
  const i = ++nextId
  return new Promise((ok, fail) => {
    const t = setTimeout(() => { if (pending.delete(i)) fail(new Error('timeout ' + cmd)) }, timeout)
    pending.set(i, { ok, fail, t })
    try { child.stdin.write(JSON.stringify({ id: i, cmd, params }) + '\n') } catch (e) { clearTimeout(t); pending.delete(i); fail(e) }
  })
}

async function call(cmd, params, timeout) {
  for (let k = 0; k < 3; k++) {
    try {
      return await callRaw(cmd, params, timeout)
    } catch (e) {
      const msg = e.message || String(e)
      if (k === 2) throw e
      if (/timeout|not ready|cdp not connected|connect-failed/.test(msg)) {
        await sleep(2500)
        if (/not ready|cdp not connected|connect-failed/.test(msg)) {
          boot()
          await sleep(2200)
        }
      } else throw e
    }
  }
}

async function page(body) {
  const r = await call('eval', {
    expression: `(async () => { try { return (${body}) } catch (e) { return { __err: String(e) } } })()`,
    awaitPromise: true,
  })
  const v = r && r.value
  if (v && v.__err) throw new Error(v.__err)
  return v
}

async function pageFetch(url) {
  return page(`(async () => {
    const r = await fetch(${JSON.stringify(url)}, { credentials: 'include' })
    const t = await r.text()
    let j = null; try { j = JSON.parse(t) } catch (e) {}
    return { status: r.status, json: j, raw: t.slice(0, 300) }
  })()`)
}

// Fetch a zhihu HTML page and return the js-initialData JSON (used for article / pin content).
async function pageHtml(url) {
  return page(`(async () => {
    const r = await fetch(${JSON.stringify(url)}, { credentials: 'include', redirect: 'follow' })
    const t = await r.text()
    const i0 = t.indexOf('id="js-initialData"')
    const i1 = t.indexOf('>', i0)
    const i2 = t.indexOf('</'+'script>', i1)
    let j = null
    if (i0 >= 0 && i2 > i1) { try { j = JSON.parse(t.slice(i1 + 1, i2)) } catch (e) {} }
    return { status: r.status, final: r.url, len: t.length, initial: j, raw: t.slice(0, 120) }
  })()`)
}

function initials(entity) {
  return (entity && entity.initialState && entity.initialState.entities) || {}
}

// Navigate the attached tab to a zhihu page and extract one entity from js-initialData
// (same-origin read — avoids cross-origin fetch which zhihu's sentry wrapper breaks).
async function navEntity(url, entityName, id) {
  await call('goto', { url }, 30000)
  const r = await call('eval', {
    expression: `(() => {
      const el = document.getElementById('js-initialData')
      if (!el) return { no: true }
      try {
        const d = JSON.parse(el.textContent)
        const ents = d.initialState && d.initialState.entities
        const e = ents && ents[${JSON.stringify(entityName)}] && ents[${JSON.stringify(entityName)}][${JSON.stringify(String(id))}]
        if (!e) return { no: true }
        return e
      } catch (e) { return { err: String(e) } }
    })()`,
    awaitPromise: false,
  })
  return r && r.value
}

async function createZhihuTab() {
  await call('createTab', { url: 'https://www.zhihu.com', foreground: false }, 20000)
  // createTab in bridge attaches it as current; ensure a page-level eval works
}

// ---------------- helpers ----------------
function sanitize(name) {
  return String(name).replace(/[\\/:*?"<>|\n\r\t]+/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-')
}
function decodeEntities(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ')
}
function inner(s) { return decodeEntities(String(s).replace(/<[^>]+>/g, '')).trim() }
function html2md(h) {
  if (!h) return ''
  let s = String(h)
  s = s.replace(/<pre><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, (_, c) => '\n```\n' + decodeEntities(c).trim() + '\n```\n')
  for (let i = 6; i >= 1; i--) {
    s = s.replace(new RegExp('<h' + i + '[^>]*>([\\s\\S]*?)<\\/h' + i + '>', 'gi'), (_, x) => '\n' + '#'.repeat(i) + ' ' + inner(x) + '\n')
  }
  s = s.replace(/<li[^>]*>/g, '\n- ').replace(/<\/li>/g, '')
  s = s.replace(/<p[^>]*>/g, '\n').replace(/<\/p>/g, '')
  s = s.replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<blockquote[^>]*>/g, '\n> ').replace(/<\/blockquote>/g, '\n')
  s = s.replace(/<\/?(?:ul|ol|p|section|figure|figcaption|hr)[^>]*>/gi, '\n')
  s = s.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, u, txt) => '[' + inner(txt) + '](' + u + ')')
  s = s.replace(/<(?:strong|b)[^>]*>/gi, '**').replace(/<\/(?:strong|b)>/gi, '**')
  s = s.replace(/<(?:em|i)[^>]*>/gi, '*').replace(/<\/(?:em|i)>/gi, '*')
  s = s.replace(/<code[^>]*>/gi, '`').replace(/<\/code>/gi, '`')
  s = s.replace(/<img[^>]*src="([^"]*)"[^>]*alt="([^"]*)"[^>]*\/?>/gi, '\n![$2]($1)\n')
  s = s.replace(/<img[^>]*src="([^"]*)"[^>]*\/?>/gi, '\n![]($1)\n')
  s = s.replace(/<[^>]+>/g, '')
  s = decodeEntities(s)
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

const BUCKETS = [
  ['AI与人工智能', ['人工智能', ' ai', '大模型', 'chatgpt', 'gpt-', '机器学习', '深度学习', '智能体', 'openai', 'claude', 'llm', '生成式', '神经网络', '算法模型', '提示词', 'agi']],
  ['程序员与职业', ['程序员', '码农', '编程', '代码', '工程师', '后端', '前端', '35岁', '裁员', 'offer', '996', '面试', 'bug', 'git', '提测', 'crud', '技术栈']],
  ['土木与建筑', ['土木', '工地', '设计院', '房地产', '施工', '造价', '钢筋', '建筑', '施工员', 'cad', '桥梁', '隧道']],
  ['考研与教育', ['考研', '复旦', '同济', '研究生', '高考', '大学', '本科', '导师', '读书', '学历', '教育', '择校', '博士', '硕士', '专业']],
  ['职场与成长', ['职场', '打工', '求职', '跳槽', '副业', '选择', '成长', '认知', '思维', '努力', '创业', '复盘']],
  ['情感与家庭', ['婚姻', '恋爱', '分手', '相亲', '渣男', '两性', '家庭', '父母', '孩子', '老婆', '老公', '彩礼', '爱情']],
  ['时事与社会', ['中美', '中国', '美国', '特朗普', '政策', '社会', '人口', '房价', '经济', '新闻', '舆论', '教育内卷']],
  ['影视与娱乐', ['电影', '电视剧', '漫画', '动漫', '游戏', '综艺', '明星', '演员']],
]
function deriveCategory(meta) {
  const topics = (meta.topics || []).map((t) => t.name || '').join(' ')
  const hay = (meta.title + ' ' + (meta.excerpt || '') + ' ' + (meta.content || '').slice(0, 4000) + ' ' + topics).toLowerCase()
  for (const [cat, words] of BUCKETS) {
    if (words.some((w) => hay.includes(w))) return cat
  }
  return '未分类'
}

// ---------------- stage: links ----------------
async function collect(urlFn) {
  const out = []
  let offset = 0
  for (let i = 0; i < 80; i++) {
    const { json } = await pageFetch(urlFn(offset))
    if (!json || !Array.isArray(json.data)) break
    out.push(...json.data)
    if (!json.paging || json.paging.is_end) break
    const m = (json.paging.next || '').match(/offset=(\d+)/)
    offset = m ? parseInt(m[1], 10) : offset + 20
    if (offset > 5000) break
    await sleep(jitter(700))
  }
  return out
}

async function fetchFullList() {
  const [articles, columns, answers, pins] = await Promise.all([
    collect((o) => `${API}/members/${USER}/articles?include=content&limit=20&offset=${o}`),
    collect((o) => `${API}/members/${USER}/column-contributions?include=content&limit=20&offset=${o}`),
    collect((o) => `${API}/members/${USER}/answers?include=content&limit=20&offset=${o}`),
    collect((o) => `${API}/members/${USER}/pins?include=content&limit=20&offset=${o}`),
  ])
  const map = new Map()
  const add = (kind, item) => {
    const t = item && item.target ? item.target : item
    const id = item && (item.id || t.id)
    if (!id || map.has(`${kind}:${id}`)) return
    map.set(`${kind}:${id}`, {
      kind,
      id: String(id),
      title: (item.title || t.title || item.excerpt || '').slice(0, 200),
      url: item.url || t.url || (kind === 'answer' ? `https://www.zhihu.com/question/${t.question ? t.question.id : ''}/answer/${id}` : `https://zhuanlan.zhihu.com/p/${id}`),
      excerpt: (item.excerpt || item.excerptTitle || t.excerpt || '').slice(0, 300),
      question: item.question ? item.question.title : (t.question ? t.question.title : ''),
    })
  }
  for (const it of articles || []) add('article', it)
  for (const it of columns || []) add('column', it)
  for (const it of answers || []) add('answer', it)
  for (const it of pins || []) add('pin', it)
  return {
    links: [...map.values()],
    totals: { article: articles && articles.length, column: columns && columns.length, answer: answers && answers.length, pin: pins && pins.length },
    raw: { articles, columns, answers, pins },
  }
}

// ---------------- stage: content ----------------
async function fetchOne(link) {
  let title = ''
  let bodyHtml = ''
  let meta = {}
  let uri = ''
  if (link.kind === 'article' || link.kind === 'column') {
    const p = await pageHtml('https://zhuanlan.zhihu.com/p/' + link.id)
    if (p.status !== 200 || !p.initial) throw new Error('article page ' + p.status + (p.raw ? ' ' + p.raw.slice(0,40) : ''))
    const map = (initials(p.initial).articles || {})[link.id] || {}
    title = map.title || link.title
    bodyHtml = map.content || ''
    meta = { excerpt: map.excerpt || link.excerpt, topics: map.topics || [], vote: map.voteup_count, comment: map.comment_count }
    uri = 'https://zhuanlan.zhihu.com/p/' + link.id
  } else if (link.kind === 'answer') {
    const { json, status } = await pageFetch(`${API}/answers/${link.id}?include=content,question,comment_count,voteup_count`)
    if (status !== 200 || !json) throw new Error('answer api ' + status)
    title = (json.question && json.question.title) || link.title || ('回答-' + link.id)
    bodyHtml = json.content || ''
    meta = { excerpt: json.excerpt || '', topics: json.question && json.question.topics, vote: json.voteup_count, comment: json.comment_count }
    uri = `https://www.zhihu.com/question/${json.question && json.question.id}/answer/${link.id}`
  } else {
    const p = await pageHtml('https://www.zhihu.com/pin/' + link.id)
    if (p.status !== 200 || !p.initial) throw new Error('pin page ' + p.status)
    const e = (initials(p.initial).pins || {})[link.id] || {}
    const segs = Array.isArray(e.content) ? e.content : []
    bodyHtml = segs.filter((s) => s).map((s) =>
      s.type === 'text' ? (s.content || '')
        : s.type === 'image' ? `![图](${s.originalUrl || s.url || ''})`
        : s.type === 'video' ? `[视频 ${s.title || ''}](${s.url || ''})` : '')
      .filter((x) => x).join('\n')
    const t0 = segs.find((s) => s && s.type === 'text' && s.content)
    title = link.title || (t0 ? (t0.content || '').slice(0, 60) : ('想法-' + link.id))
    meta = { excerpt: link.excerpt, topics: e.topics, vote: e.voteup_count, comment: e.comment_count }
    uri = 'https://www.zhihu.com/pin/' + link.id
  }
  if (!meta.topics) meta.topics = []
  const md = html2md(bodyHtml)
  const category = deriveCategory({ title, excerpt: meta.excerpt || '', content: md, topics: meta.topics })
  const head = [
    `# ${title}`,
    '',
    `> 类型：${link.kind === 'answer' ? '回答' : link.kind === 'pin' ? '想法' : '文章'}`,
    `> 链接：<${uri}>`,
    meta.excerpt ? `> 摘要：${meta.excerpt}` : '',
    `> 赞同 ${meta.vote ?? '-'} · 评论 ${meta.comment ?? '-'}`,
    `> 分类：${category} · 收录：${new Date().toISOString().slice(0, 10)}`,
    '',
    '---',
    '',
    md,
    '',
  ].filter(Boolean)
  return { category, md: head.join('\n'), title }
}

// ---------------- main ----------------
function loadLinks() { return JSON.parse(readFileSync(LINKS_FILE, 'utf8')) }
function loadState() {
  if (existsSync(STATE_FILE)) return JSON.parse(readFileSync(STATE_FILE, 'utf8'))
  return { done: {}, failed: [], startedAt: new Date().toISOString() }
}
function saveState(s) { mkdirSync(join(ROOT, 'links'), { recursive: true }); writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)) }

async function cmdLinks() {
  const res = await fetchFullList()
  mkdirSync(join(ROOT, 'links'), { recursive: true })
  writeFileSync(LINKS_FILE, JSON.stringify(res, null, 2))
  writeFileSync(join(ROOT, 'links', 'links.md'), res.links.map((l, i) => `${i + 1}. [${l.title}](${l.url}) · ${l.kind}${l.question ? ' · ' + l.question : ''}`).join('\n'))
  console.log('links collected:', res.links.length, JSON.stringify(res.totals))
}

async function cmdContent() {
  const { links } = JSON.parse(readFileSync(LINKS_FILE, 'utf8'))
  const state = loadState()
  const total = links.length
  let idx = 0
  for (const link of links) {
    idx++
    const key = `${link.kind}:${link.id}`
    if (state.done[key]) continue
    try {
      const out = await fetchOne(link)
      const cat = out.category
      const dir = join(ROOT, sanitize(cat))
      mkdirSync(dir, { recursive: true })
      const fname = sanitize(out.title.slice(0, 60) || link.id) + '-' + link.id + '.md'
      writeFileSync(join(dir, fname), out.md)
      state.done[key] = join(sanitize(cat), fname)
    } catch (e) {
      state.failed.push({ key, err: e.message })
      console.log(`[${idx}/${total}] FAIL ${key} → ${e.message}`)
    }
    saveState(state)
    if (idx % 5 === 0 || idx === total) console.log(`[${idx}/${total}] done=${Object.keys(state.done).length} fail=${state.failed.length}`)
    await sleep(jitter())
  }
  console.log('content done:', Object.keys(state.done).length, 'failed:', state.failed.length)
}

function cmdStats() {
  const st = loadState()
  const cat = {}
  for (const f of Object.values(st.done)) {
    const c = f.split('/')[0]
    cat[c] = (cat[c] || 0) + 1
  }
  console.log('done:', Object.keys(st.done).length, 'failed:', st.failed.length)
  console.log('by category:', JSON.stringify(cat, null, 2))
  if (st.failed.length) console.log('sample fails:', st.failed.slice(0, 10))
}

async function main() {
  const cmd = process.argv[2] || ''
  boot()
  const ok = await Promise.race([ready, sleep(8000)])
  if (!ok) {
    console.error('bridge not ready (cdp ws busy — retry later)')
    process.exit(3)
  }
  await connectZhihuTab()
  if (cmd === 'links') await cmdLinks()
  else if (cmd === 'content') await cmdContent()
  else if (cmd === 'stats') cmdStats()
  else { console.error('usage: links | content | stats'); process.exit(2) }
  process.exit(0)
}

async function connectZhihuTab() {
  // relative /api calls must run on the www.zhihu.com origin (zhuanlan origin would 404 them)
  const pages = await call('getTargets', {}, 20000)
  const pgs = (pages && pages.pages) || []
  const zh = pgs.find((p) => (p.url || '').startsWith('https://www.zhihu.com') || (p.url || '').startsWith('http://www.zhihu.com'))
  if (zh) { await call('pick', { targetId: zh.targetId }, 20000); return }
  await call('createTab', { url: 'https://www.zhihu.com', foreground: false }, 20000)
  // make sure the new tab ended up on www (in case of redirects)
  const pages2 = await call('getTargets', {}, 20000)
  const zh2 = (pages2.pages || []).find((p) => (p.url || '').startsWith('https://www.zhihu.com'))
  if (zh2) await call('pick', { targetId: zh2.targetId }, 20000)
}

main()