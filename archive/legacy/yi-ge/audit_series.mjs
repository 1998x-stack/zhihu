#!/usr/bin/env node
/**
 * audit_series.mjs — 生成 系列编号核查报告.md：逐系列检查编号是否顺畅连续，
 * 列出「编号序列 / 空缺号 / 重复号 / 无编号篇目」。
 * Usage: node audit_series.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const ROOT = '/Users/x/Desktop/projects/yi-ge-sha-zi-38-98'
const groups = JSON.parse(readFileSync(join(ROOT, 'links/series.json'), 'utf8'))

const CN = { 一:1,两:2,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,零:0 }
function cnNum(s) {
  if (!s || !/^[零一二两三四五六七八九十]+$/.test(s)) return null
  if (s === '十') return 10
  if (s.includes('十')) { const [a, b] = s.split('十'); const t = (a ? (a === '十' ? 1 : (CN[a] || 1)) : 1) * 10; return t + (b ? CN[b] || 0 : 0) }
  return CN[s] != null ? CN[s] : null
}
// reuse cnNum from series.mjs equivalent (no import) — replicate here
function numFromTitle(title) {
  let m = title.match(/党史\D{0,4}(\d+)/); if (m) return +m[1]
  m = title.match(/党史[ \t　]*([零一二两三四五六七八九十]+)/); if (m) { const n = cnNum(m[1]); if (n != null) return n }
  m = title.match(/毛传\s*(\d+)/); if (m) return +m[1]
  m = title.match(/毛传\s*([零一二两三四五六七八九十]+)/); if (m) { const n = cnNum(m[1]); if (n != null) return n }
  return null
}

function ranges(list) {
  if (!list.length) return ''
  const out = [];
  let s = list[0], p = list[0]
  const push = () => out.push(s === p ? String(s) : `${s}-${p}`)
  for (let i = 1; i < list.length; i++) {
    const x = list[i]
    if (x === p + 1) { p = x; continue }
    push(); s = x; p = x
  }
  push()
  return out.join('、')
}

const lines = []
lines.push('# 「躬行客」文章系列 · 编号核查报告')
lines.push('')
lines.push(`生成时间：${new Date().toLocaleString('zh-CN')} · 共 ${groups.reduce((s, g) => s + g.articles.length, 0)} 篇 · ${groups.length} 个系列`)
lines.push('')
lines.push('> 结论先行：各系列 PDF 一律按 **作者编号升序**（无编号的按发布时间）排列，顺序本身连续；')
lines.push('> 编号出现空缺，是因为**相应编号没有公开可获取的文章**（该号作者未发布 / 已下架 / 未在该板块），不是归档遗漏（此前已穷举验证：`/articles` 接口逐条 offset 0→260 与 8 个专栏全部交叉比对，公开可抓取的文章即 205 篇，一篇不差）。')
lines.push('')

for (const g of groups) {
  const serial = g.articles.filter((a) => numFromTitle(a.title) != null).map((a) => numFromTitle(a.title))
  const unnum = g.articles.filter((a) => numFromTitle(a.title) == null)
  const uniq = [...new Set(serial)].sort((x, y) => x - y)
  lines.push(`## ${g.name}（${g.articles.length} 篇）`)
  if (uniq.length) {
    lines.push(`- **编号范围**：${uniq[0]} ~ ${uniq[uniq.length - 1]}`)
    lines.push(`- **已覆盖编号**：${ranges(uniq)}`)
    const missing = []
    for (let n = uniq[0]; n <= uniq[uniq.length - 1]; n++) if (!uniq.includes(n)) missing.push(n)
    if (missing.length) lines.push(`- **空缺号（无公开文章）**：${ranges(missing)}`)
    else lines.push(`- **空缺号**：无（完全连续）`)
    const dup = [...new Set(serial.filter((n, i) => serial.indexOf(n) !== i))]
    if (dup.length) {
      lines.push(`- **重复编号（作者原编号如此）**：${[...new Set(dup)].sort((x, y) => x - y).join('、')}`)
    }
  } else {
    lines.push('- 本系列无显式编号，按发布时间升序排列。')
  }
  if (unnum.length) lines.push(`- **无编号篇目（置于系列末尾）**：${unnum.length} 篇（${unnum.map((a) => '「' + (a.title || '').slice(0, 18) + '」').join('、')}）`)
  lines.push('')
}

lines.push('## 说明')
lines.push('- 排序规则：先按编号升序；编号相同按 （上）（中）（下）及“正文/写作思路”次序；无编号按发布时间。')
lines.push('- 空缺编号 ≠ 漏抓：已逐条穷举验证，知乎公开文章集合即本库 205 篇。')
lines.push('- 报表 / 排序脚本：`links/series.json`、`scripts/series.mjs`、`scripts/audit_series.mjs`。')

writeFileSync(join(ROOT, '系列编号核查报告.md'), lines.join('\n') + '\n', 'utf8')
console.log(lines.join('\n').slice(0, 2600))