#!/usr/bin/env node
/**
 * build-corpus.mjs — 把 9 个来源的知乎/公众号内容合并成一份统一语料（kit 可直接 build 的形态）。
 *
 * 三种正文存储形态（实测）：
 *   md-tree   : <dir>/<分类>/*.md         （zhihu / xieming-zhihu / zhihu-follow）
 *   kit-body  : <dir>/tmp_body/*.json     （hot-1000 / soulflare / tengxun / lao-cishuo / yi-ge）
 *   weixin    : <dir>/wx_body/<专辑>/*.md （公众号，独立 platform）
 *
 * 输出（默认 ./corpus）：
 *   links/articles.json   统一清单（含 source/platform/votes/created/dup 信息）
 *   tmp_body/<id>.json    正文 + 可选深度分析（md 已去掉重复 H1 与管道生成的 meta 引用）
 *   manifest.json         来源计数、去重统计、剔空壳统计、体长分布
 *
 * 用法:  node build-corpus.mjs [--report] [--out DIR] [--root DIR] [--min-chars N]
 *   默认 --report 只统计不落盘。
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { join, basename, dirname } from 'node:path'

const ARG = process.argv.slice(2)
const argOf = (name, dflt) => { const i = ARG.indexOf(name); return i >= 0 ? ARG[i + 1] : dflt }
const ROOT = argOf('--root', '/Users/x/Desktop/projects')
const OUT = argOf('--out', join(process.cwd(), 'corpus'))
const MIN_CHARS = Number(argOf('--min-chars', '20'))
const REPORT_ONLY = ARG.includes('--report')

const SRC = [
  { key: 'xieming',    dir: 'xieming-zhihu',        kind: 'md-tree',  platform: 'zhihu', label: '知乎·AI狂人日记收藏夹' },
  { key: 'follow',     dir: 'zhihu-follow',         kind: 'md-tree',  platform: 'zhihu', label: '知乎·关注流高互动' },
  { key: 'zhihu',      dir: 'zhihu',                kind: 'md-tree',  platform: 'zhihu', label: '知乎·首页≥1万赞' },
  { key: 'tengxun',    dir: 'tengxun-tech-org',     kind: 'kit-body', platform: 'zhihu', label: '知乎·腾讯技术工程机构号' },
  { key: 'soulflare',  dir: 'zhihu-soulflare',      kind: 'kit-body', platform: 'zhihu', label: '知乎·soulflare-63' },
  { key: 'yige',       dir: 'yi-ge-sha-zi-38-98',   kind: 'md-tree',  platform: 'zhihu', label: '知乎·躬行客' },
  { key: 'laocishuo',  dir: 'lao-cishuo-shuihu',    kind: 'kit-body', platform: 'zhihu', label: '知乎·老慈说水浒专栏' },
  { key: 'hot1000',    dir: 'zhihu-hot-1000',       kind: 'kit-body', platform: 'zhihu', label: '知乎·首页高赞精选' },
  { key: 'weixin',     dir: 'weixin-gonghangx',     kind: 'weixin',   platform: 'weixin', label: '公众号·躬行客系列' },
]
const WEIXIN_ALBUM = { '6': '毛泽东传', '8': '苏区的斗争', '10': '长征', '11': '延安', '12': '解放战争' }

// ---------------- 解析 ----------------
function parseFront(text) {
  const m = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!m) return { fm: {}, body: String(text) }
  const fm = {}
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i < 0) continue
    const k = line.slice(0, i).trim()
    let v = line.slice(i + 1).trim()
    if (!k) continue
    v = v.replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')
    fm[k] = v
  }
  return { fm, body: String(text).slice(m[0].length) }
}

const num = (v) => { const n = Number(String(v == null ? '' : v).replace(/[, ]/g, '')); return Number.isFinite(n) ? n : 0 }
// 管道生成的重复 H1 与 meta 引用行：不是正文
function cleanBody(body) {
  let s = String(body || '').replace(/^\s+/, '')
  s = s.replace(/^#\s+.*\r?\n+/, '')
  s = s.replace(/^>\s*(类型|来自你关注的问题|原文|来源)[^\n]*\r?\n+/g, '')
  return s.trim()
}
// follow 语料把正文与深度分析分成两段
function splitAnalysis(body) {
  const i = body.search(/^##\s*深度分析\s*$/m)
  if (i < 0) return { text: body, analysis: '' }
  const text = body.slice(0, i).replace(/^##\s*正文\s*$/m, '').trim()
  const analysis = body.slice(i).replace(/^##\s*深度分析\s*$/m, '').trim()
  return { text, analysis }
}
// 「原文链接」必须是能打开的页面：kit-body 来源（tengxun/laocishuo/soulflare/hot1000）的 url 字段
// 是 /api/v4/… 端点，点开 403。实测合并语料有 278 条中招 —— 在语料层修正，PDF 才不会带坏链接。
const API_URL_RE = /\/api\/v4\//
const PAGE_URL_RE = /zhihu\.com\/(question\/\d+\/answer\/\d+|p\/\d+)/
function pageUrl(type, url, id) {
  const u = String(url || '')
  if (u && !API_URL_RE.test(u) && PAGE_URL_RE.test(u)) return u.split('?')[0]
  if (/mp\.weixin\.qq\.com/.test(u)) return u
  return type === 'article' ? 'https://zhuanlan.zhihu.com/p/' + id : 'https://www.zhihu.com/answer/' + id
}
const idFromFile = (f) => { const m = basename(f).match(/_(\d{6,})\.md$/); return m ? m[1] : '' }
function typeOf(fm, url, fname) {
  const t = String(fm.type || '')
  if (/文章|article|post/i.test(t)) return 'article'
  if (/回答|answer/i.test(t)) return 'answer'
  if (/\/answer\//.test(url)) return 'answer'
  if (/zhuanlan|mp\.weixin|\/p\//.test(url)) return 'article'
  if (/_post_/.test(fname)) return 'article'
  return 'answer'
}

function readMdTree(src) {
  const base = join(ROOT, src.dir)
  const out = []
  if (!existsSync(base)) return out
  for (const cat of readdirSync(base)) {
    if (/^(README|analysis|_work|links|scripts|tmp|docs|raw|tools|batch|node_modules|\.)/.test(cat)) continue
    const p = join(base, cat)
    let st; try { st = statSync(p) } catch { continue }
    if (!st.isDirectory()) continue
    for (const f of readdirSync(p)) {
      if (!f.endsWith('.md')) continue
      let raw; try { raw = readFileSync(join(p, f), 'utf8') } catch { continue }
      const { fm, body } = parseFront(raw)
      const id = String(fm.aid || fm.article_id || fm.id || idFromFile(f) || '')
      if (!id) continue
      const url0 = String(fm.url || '')
      const ty0 = typeOf(fm, url0, f)
      const url = pageUrl(ty0, url0, id)
      const { text, analysis } = splitAnalysis(cleanBody(body))
      out.push({
        id, type: ty0, title: String(fm.title || '').trim(),
        author: String(fm.author || '').trim(), url,
        voteup: num(fm.likes ?? fm.votes ?? fm.voteup), comments: num(fm.comments),
        created: /^\d+$/.test(String(fm.created || '')) ? num(fm.created) : 0,
        published: String(fm.publish || ''),
        text, analysis, source: src.key, sourceLabel: src.label,
        sourceCat: String(fm.category || cat), platform: src.platform,
      })
    }
  }
  return out
}

function readKitBody(src) {
  const base = join(ROOT, src.dir, 'tmp_body')
  const out = []
  if (!existsSync(base)) return out
  for (const f of readdirSync(base)) {
    if (!f.endsWith('.json')) continue
    let j; try { j = JSON.parse(readFileSync(join(base, f), 'utf8')) } catch { continue }
    const id = String(j.id || basename(f, '.json'))
    if (!id) continue
    const url0 = String(j.url || '')
    const ty0 = typeOf({ type: j.type }, url0, f)
    const url = pageUrl(ty0, url0, id)
    const { text, analysis } = splitAnalysis(cleanBody(j.md || ''))
    out.push({
      id, type: ty0, title: String(j.title || '').trim(),
      author: String(j.author || '').trim(), url,
      voteup: num(j.voteup), comments: num(j.comment), created: num(j.created),
      published: '', text, analysis, source: src.key, sourceLabel: src.label,
      sourceCat: '', platform: src.platform,
    })
  }
  return out
}

function readWeixin(src) {
  const base = join(ROOT, src.dir, 'wx_body')
  const out = []
  if (!existsSync(base)) return out
  for (const hid of readdirSync(base)) {
    const p = join(base, hid)
    let st; try { st = statSync(p) } catch { continue }
    if (!st.isDirectory()) continue
    for (const f of readdirSync(p)) {
      if (!f.endsWith('.md')) continue
      let raw; try { raw = readFileSync(join(p, f), 'utf8') } catch { continue }
      const { fm, body } = parseFront(raw)
      const m = f.match(/^(\d+)_/)
      const seq = m ? m[1] : ''
      const id = 'wx-' + hid + '-' + seq
      out.push({
        id, type: 'article', title: String(fm.title || basename(f, '.md')).trim(),
        author: String(fm.author || '').trim(), url: String(fm.url || ''),
        voteup: 0, comments: 0, created: 0, published: String(fm.publish || ''),
        text: cleanBody(body), analysis: '', source: src.key, sourceLabel: src.label,
        sourceCat: WEIXIN_ALBUM[hid] || ('专辑' + hid), platform: 'weixin',
        album: WEIXIN_ALBUM[hid] || ('专辑' + hid), seq,
      })
    }
  }
  return out
}

// ---------------- 合并 ----------------
const all = []
const perSource = {}
for (const src of SRC) {
  const rows = src.kind === 'md-tree' ? readMdTree(src) : src.kind === 'kit-body' ? readKitBody(src) : readWeixin(src)
  perSource[src.key] = rows.length
  all.push(...rows)
}

const bodyLen = (r) => r.text.replace(/\s+/g, '').length
// 去重：同一 answer/article id 只留信息最全的一份
const byKey = new Map()
let dupGroups = 0, dupDropped = 0
for (const r of all) {
  const k = r.type + ':' + r.id
  const prev = byKey.get(k)
  if (!prev) { byKey.set(k, { ...r, sources: [r.source] }); continue }
  dupGroups++
  const keepNew = bodyLen(r) > bodyLen(prev) * 1.1 ||
    (bodyLen(r) >= bodyLen(prev) * 0.9 && r.voteup > 0 && !prev.voteup) ||
    (bodyLen(r) >= bodyLen(prev) * 0.9 && r.created > 0 && !prev.created)
  const win = keepNew ? r : prev
  const lose = keepNew ? prev : r
  byKey.set(k, {
    ...win,
    voteup: Math.max(win.voteup, lose.voteup),
    comments: Math.max(win.comments, lose.comments),
    created: win.created || lose.created,
    analysis: win.analysis || lose.analysis,
    url: win.url || lose.url,
    author: win.author || lose.author,
    sources: [...new Set([...(prev.sources || [prev.source]), lose.source])],
  })
  dupDropped++
}
const merged = [...byKey.values()]
// 空壳判据（实测校准）：不能再拿"正文长度"当唯一标准 —— follow 语料里有 894 篇真实短回答（38~105 字），
// 每篇都带 298~509 字的深度分析，按字数砍会把它们连同分析一起丢掉。
// 规则：正文 ≥ MIN_CHARS，或 正文+深度分析 ≥ MIN_CHARS*4 就算有内容；只剔真正的一条式/空白。
const analysisLen = (r) => String(r.analysis || '').replace(/\s+/g, '').length
const kept = merged.filter((r) => {
  if (bodyLen(r) >= MIN_CHARS || (bodyLen(r) + analysisLen(r)) >= MIN_CHARS * 4) return true
  return false
})
const dropped = merged.filter((r) => !(bodyLen(r) >= MIN_CHARS || (bodyLen(r) + analysisLen(r)) >= MIN_CHARS * 4))
// 纯图正文（去掉图片语法后几乎没字）：改成"图注+链接"体例后只剩一个链接，属真空壳
const imgOnly = kept.filter((r) => r.text.replace(/![[^]]*]([^)]*)/g, '').replace(/s+/g, '').length < MIN_CHARS && !r.analysis)

// ---------------- 报告 ----------------
const hist = {}
for (const r of merged) { const b = bodyLen(r); const k = b < 60 ? '<60' : b < 120 ? '60-119' : b < 200 ? '120-199' : b < 500 ? '200-499' : b < 2000 ? '500-1999' : '2000+'; hist[k] = (hist[k] || 0) + 1 }
const byPlatform = kept.reduce((a, r) => (a[r.platform] = (a[r.platform] || 0) + 1, a), {})
console.log('== 来源计数 ==')
for (const s of SRC) console.log('  ' + s.label.padEnd(24, ' '), String(perSource[s.key]).padStart(5))
console.log('  合计原始', all.length)
console.log('\n== 去重 ==')
console.log('  唯一条目', merged.length, '· 重复组', dupGroups, '· 丢弃重复', dupDropped)
console.log('\n== 剔空壳（正文<' + MIN_CHARS + ' 字）==')
console.log('  保留', kept.length, '· 剔除', dropped.length)
const dropBySource = {}
for (const r of dropped) dropBySource[r.source] = (dropBySource[r.source] || 0) + 1
for (const s of SRC) {
  const d = dropBySource[s.key] || 0
  if (d) console.log('  ' + s.label.padEnd(24, ' '), '剔除', String(d).padStart(4), ' / ', String(perSource[s.key]).padStart(4), '=' , (d / perSource[s.key] * 100).toFixed(0) + '%')
}
console.log('\n== 正文长度分布（去重后）==')
Object.entries(hist).forEach(([k, v]) => console.log('  ' + k.padEnd(10), String(v).padStart(5)))
console.log('\n== 按平台 ==', JSON.stringify(byPlatform))
console.log('\n== 纯图正文（图注体例下只剩链接）== ', imgOnly.length)
if (imgOnly.length) imgOnly.slice(0, 3).forEach((r) => console.log('  [' + r.source + '] ' + String(r.title).slice(0, 40)))
console.log('\n== 深度分析覆盖 ==', kept.filter((r) => r.analysis).length, '/', kept.length)
console.log('== 有赞数 ==', kept.filter((r) => r.voteup > 0).length, '/', kept.length)
const multi = kept.filter((r) => (r.sources || []).length > 1)
console.log('== 跨源重复（合并后仍在的）==', multi.length)
if (dropped.length) {
  console.log('\n== 被剔除样本（前 8）==')
  dropped.slice(0, 8).forEach((r) => console.log('  [' + r.source + '] ' + bodyLen(r) + '字 · ' + String(r.title).slice(0, 40)))
}

if (REPORT_ONLY) { console.log('\n（--report 模式：未落盘）'); process.exit(0) }

// ---------------- 落盘 ----------------
mkdirSync(join(OUT, 'links'), { recursive: true })
mkdirSync(join(OUT, 'tmp_body'), { recursive: true })
const articles = kept
  .sort((a, b) => b.voteup - a.voteup)
  .map((r) => ({
    id: r.id, type: r.type, title: r.title, author: r.author,
    url: r.url, voteup: r.voteup, comments: r.comments, created: r.created,
    platform: r.platform, source: r.source, sources: r.sources || [r.source],
    sourceCat: r.sourceCat, album: r.album || '', hasAnalysis: !!r.analysis,
  }))
writeFileSync(join(OUT, 'links/articles.json'), JSON.stringify(articles, null, 1))
// 被剔除的条目必须逐 id 落账：否则"落盘 N 篇、入册 N-2 篇"这种差额永远只能靠记忆解释
writeFileSync(join(OUT, 'links/dropped.jsonl'), dropped.map((r) => JSON.stringify({
  id: r.id, type: r.type, source: r.source, sources: r.sources || [r.source],
  title: String(r.title || '').slice(0, 80), voteup: r.voteup || 0,
  bodyChars: bodyLen(r), analysisChars: analysisLen(r),
  reason: 'stub: 正文<' + MIN_CHARS + '字且无深度分析',
})).join('\n') + (dropped.length ? '\n' : ''))
for (const r of kept) {
  const md = [
    r.text,
    r.analysis ? '\n\n## 深度分析\n\n' + r.analysis : '',
  ].join('').trim()
  writeFileSync(join(OUT, 'tmp_body', r.id + '.json'), JSON.stringify({
    id: r.id, type: r.type, title: r.title, author: r.author, url: r.url,
    voteup: r.voteup, created: r.created, platform: r.platform,
    sources: r.sources || [r.source], md,
  }, null, 1))
}
// verify 的 2b) 截断断言读这个文件：缺它就会静默跳过。合并语料没有"端点总数"，
// 但 rawTotal/unique/kept 三个数仍能证明"没有悄悄少归档"，所以如实写出来。
writeFileSync(join(OUT, 'links/enumerate_meta.json'), JSON.stringify({
  source: 'merged', target: 'local-corpus', collected: merged.length, kept: kept.length,
  rawTotal: all.length, unique: merged.length, limit: kept.length,
  totals: 0, reachedEnd: true, duplicates: dupDropped, truncated: false, sampled: false,
  createdAt: new Date().toISOString(),
}, null, 1))
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({
  builtAt: new Date().toISOString(), minChars: MIN_CHARS,
  perSourceRaw: perSource, rawTotal: all.length, unique: merged.length,
  dupGroups, dupDropped, kept: kept.length, droppedStub: dropped.length,
  bodyHist: hist, byPlatform,
  withAnalysis: kept.filter((r) => r.analysis).length,
  withVotes: kept.filter((r) => r.voteup > 0).length,
}, null, 1))
console.log('\n已写入 ' + OUT + ' · articles ' + articles.length + ' · tmp_body ' + kept.length)
