#!/usr/bin/env node
/**
 * analyze.mjs — 汇总抓取结果 → analysis.md。
 * 读取 links/links.json、links/progress.json 与 {category}/*.md，产出统计与洞察。
 */
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const LINKS = JSON.parse(readFileSync(join(ROOT, 'links', 'links.json'), 'utf8'))
const links = LINKS.links || []
const progress = existsSync(join(ROOT, 'links', 'progress.json')) ? JSON.parse(readFileSync(join(ROOT, 'links', 'progress.json'), 'utf8')) : { done: {}, failed: [] }
const done = progress.done || {}

const STOP = new Set('的了和是在我有就都而对与及或一个不也这那你们他们她们它们它他说说来看去于中上下为之然。，、？！；：“”‘’（）《》…—‘、·-[]()/@#*. \n\tabcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')
const freq = new Map()
const acts = new Map() // 赞同/评论 total by category
const lenByCat = new Map()
let totalChars = 0

function count(cat, val) { acts.set(cat, (acts.get(cat) || 0) + (val >>> 0)) }

const files = []
for (const rel of Object.values(done)) {
  const abs = join(ROOT, rel)
  if (existsSync(abs)) files.push(rel)
}

for (const rel of files) {
  const text = readFileSync(join(ROOT, rel), 'utf8')
  const cat = rel.split('/')[0]
  totalChars += text.length
  lenByCat.set(cat, (lenByCat.get(cat) || 0) + text.length)
  const m = text.match(/赞同 (\d+) · 评论 (\d+)/)
  if (m) { count(cat, parseInt(m[1], 10)) }
  // word freq over CJK
  for (const ch of text) {
    if (STOP.has(ch) || ch.codePointAt(0) < 0x4e00 || ch.codePointAt(0) > 0x9fff) continue
    freq.set(ch, (freq.get(ch) || 0) + 1)
  }
}

function mdEscape(s) { return String(s).replace(/\|/g, '\\|') }
const catCounts = {}
for (const rel of files) catCounts[rel.split('/')[0]] = (catCounts[rel.split('/')[0]] || 0) + 1

let lines = []
lines.push('# 知乎用户「AI狂人日记」公开发布内容分析报告', '')
lines.push(`- 用户：xie-ming-70-64（AI狂人日记） · 抓取时间：${LINKS.fetched || new Date().toISOString().slice(0, 19).replace('T', ' ')}`)
lines.push(`- 链接总数（去重后）：${links.length}（文章 ${links.filter(l => l.kind === 'article').length} · 回答 ${links.filter(l => l.kind === 'answer').length} · 想法 ${links.filter(l => l.kind === 'pin').length}；专栏 13 篇与文章重叠去重）`)
lines.push(`- 成功保存：${files.length} 篇；失败：${(progress.failed || []).length} 条`)
lines.push(`- 总字符数：${totalChars.toLocaleString()}（含标题/元信息）`)
lines.push('', '## 一、分类分布', '')
lines.push('| 分类 | 篇数 | 平均长度(字符) | 平均赞同 |')
lines.push('| --- | ---: | ---: | ---: |')
for (const [cat, n] of Object.entries(catCounts).sort((a, b) => b[1] - a[1])) {
  const avgLen = Math.round((lenByCat.get(cat) || 0) / n)
  const l = join(ROOT, cat)
  const acs = acts.get(cat) || 0
  lines.push(`| ${mdEscape(cat)} | ${n} | ${avgLen} | ${Math.round(acs / n)} |`)
}
lines.push('', '## 二、内容类型分布', '')
lines.push('| 类型 | 数量 |')
lines.push('| --- | ---: |')
for (const kind of ['article', 'answer', 'pin']) {
  const n = Object.keys(done).filter(k => k.startsWith(kind + ':')).length
  lines.push(`| ${kind === 'article' ? '文章' : kind === 'answer' ? '回答' : '想法'} | ${n} |`)
}
lines.push('', '## 三、主题关键词（正文高频汉字 Top 40）', '')
const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40)
lines.push('`' + top.map(([c, n]) => `${c}(${n})`).join(' ') + '`')
lines.push('', '## 四、失败项（如存在）', '')
if (progress.failed && progress.failed.length) {
  lines.push(`共 ${progress.failed.length} 条：`)
  for (const f of progress.failed.slice(0, 20)) lines.push(`- \`${f.key}\` → ${mdEscape(f.err)}`)
} else lines.push('无（全部抓取成功）')
lines.push('', '## 五、方法与限制', '')
lines.push('- 抓取方式：通过用户本人登录态的 Chrome CDP 桥，同源调用 Zhihu Web API（`/api/v4/members/xie-ming-70-64/{articles,answers,pins}` 分页 + 逐条取正文），严格限速，避免 429。')
lines.push('- 范围：该用户公开发布的全部内容（文章 129（13 篇同于专栏）、回答 188、想法 7）；**知乎无公开「已赞同」名单**（`/likes` 页与 API 均 404），故按用户确认改为抓取其公开作品。')
lines.push('- 分类：按汇出的正文关键词/话题打标签（多次媒体词不计入统计）。')
lines.push('- 正文格式化：HTML 经轻量转换器转 Markdown；复杂表格/公式可能简化。')
lines.push('', '---', '', `*报告生成：${new Date().toISOString().slice(0, 19).replace('T', ' ')}*`, '')
writeFileSync(join(ROOT, 'analysis.md'), lines.join('\n'))
console.log('analysis.md written')