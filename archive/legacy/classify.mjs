// templates/classify.mjs — 关键词分类 → 分卷 series.json（规则自上而下，命中即止；含「全集」册）
// 用法: node templates/classify.mjs            # 预览分布
//       node templates/classify.mjs write      # 写 links/series.json
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const ROOT = process.cwd()
const arts = JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8'))

// ==== 规则表：越具体越靠前；每卷 keywords 命中即归入 ====
const VOLS = [
  { name: '卷A', kws: [] },
  { name: '卷B', kws: [] },
  { name: '其他', kws: [] },
]
// 已含「全集」卷名可改；FULL_NAME='' 则不出全集
const FULL_NAME = '全集'   // 置空则不出全集册

function pick(title) { for (const v of VOLS) { if (v.kws.length && v.kws.some((k) => title.includes(k))) return v.name } return VOLS[VOLS.length - 1].name }
const bucket = {}
for (const a of arts) { const n = pick(a.title || ''); (bucket[n] = bucket[n] || []).push(a) }
console.log('== 分布 ==', Object.entries(bucket).map(([k, v]) => `${k}:${v.length}`).join(' | '), 'total:', arts.length)

if (process.argv[2] === 'write') {
  const order = VOLS.map((v) => v.name).filter((n) => bucket[n] && bucket[n].length)
  const series = order.map((n) => ({ name: n, articles: bucket[n].map((a) => ({ id: a.id, title: a.title, url: a.url, created: a.created, updated: a.updated })) }))
  if (FULL_NAME) series.unshift({ name: FULL_NAME, articles: arts.map((a) => ({ id: a.id, title: a.title, url: a.url, created: a.created, updated: a.updated })) })
  writeFileSync(join(ROOT, 'links/series.json'), JSON.stringify(series, null, 1))
  console.log('wrote series.json:', series.map((s) => `${s.name}=${s.articles.length}`).join(' | '))
}