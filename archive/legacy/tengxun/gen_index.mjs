#!/usr/bin/env node
/** gen_index.mjs — 生成 index.csv + README.md（在 tmp_body 就绪后运行） */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const ROOT = '/Users/x/Desktop/tengxun-tech-org'
const BODY = join(ROOT, 'tmp_body')
let SERIES = JSON.parse(readFileSync(join(ROOT, 'links/series.json'), 'utf8')).filter((g) => g.articles.length > 0)
const OTHER = SERIES.filter((g) => g.name === '综合与其他');
SERIES = SERIES.filter((g) => g.name !== '综合与其他').concat(OTHER)

let rows = []
let totalHave = 0
for (const g of SERIES) {
  for (const a of g.articles) {
    let md = ''
    try { md = JSON.parse(readFileSync(join(BODY, a.id + '.json'), 'utf8')).md || '' } catch {}
    if (md) totalHave++
    rows.push({ series: g.name, id: a.id, title: (a.title || '').replace(/,/g, '，'), date: a.updated ? new Date(a.updated * 1000).toLocaleDateString('zh-CN') : '', wc: md ? md.replace(/\s/g, '').length : 0, url: a.url || '' })
  }
}
const csv = ['系列,id,标题,发布日期,字数,链接\n'].concat(rows.map((r) => `${r.series},${r.id},"${r.title}",${r.date},${r.wc},${r.url}`)).join('\n')
writeFileSync(join(ROOT, 'index.csv'), csv, 'utf8')

const lines = []
lines.push('# 腾讯技术工程 · 知乎机构号文章合集（tengxun-tech-org）')
lines.push('')
lines.push('机构号：[腾讯技术工程](https://www.zhihu.com/org/teng-xun-ji-zhu-gong-cheng/posts) 文章全量归档（Markdown + 分类 + PDF）。')
lines.push('')
lines.push('## 系列总览')
lines.push('')
lines.push('| # | 系列 | 篇数 | 已抓 |')
lines.push('| --- | --- | --- | --- |')
let gi = 1, tot = 0, totHave = 0
for (const g of SERIES) {
  let have = 0
  for (const a of g.articles) { try { if (existsSync(join(BODY, a.id + '.json'))) have++ } catch {} }
  tot += g.articles.length; totHave += have
  lines.push(`| ${String(gi).padStart(2, '0')} | ${g.name} | ${g.articles.length} | ${have} ${have === g.articles.length ? '✅' : '⚠️'} |`)
  gi++
}
lines.push(`| | **合计** | **${tot}** | **${totHave}** |`)
lines.push('')
lines.push('## 说明')
lines.push('- 每篇一个 Markdown 存于 `tmp_body/<id>.json`（md 字段）；索引见 `index.csv`；')
lines.push('- 分类规则：`scripts/series.mjs`（标题+摘要关键词，17 类，优先级从上到下）；')
lines.push('- PDF：`scripts/org_pdf.mjs`（每册=封面→可点目录→正文），输出在 `pdf/`；')
lines.push('- 版权归原作者所有，本仓库仅供个人学习/研究整理。')
writeFileSync(join(ROOT, 'README.md'), lines.join('\n'), 'utf8')
console.log('index.csv + README.md written; fetch:', totalHave, '/', tot)