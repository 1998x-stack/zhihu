// templates/verify.mjs — 交付前验收：数量/唯一性/覆盖/PDF页数/图像对象/TOC/新鲜度
// 用法: node templates/verify.mjs
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
const ROOT = process.cwd()
const ok = (b) => (b ? '✅' : '❌')
let fail = 0
const line = (...t) => console.log(...t)

const arts = JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8'))
const ids = new Set(arts.map((a) => a.id))
line(`1) 枚举: ${arts.length} 条, 唯一 id ${ids.size} ${ok(ids.size === arts.length)}`); if (ids.size !== arts.length) fail++

const body = readdirSync(join(ROOT, 'tmp_body')).map((f) => f.replace(/\.json$/, ''))
const missing = arts.filter((a) => !existsSync(join(ROOT, 'tmp_body', a.id + '.json')))
line(`2) 正文覆盖: ${arts.length - missing.length}/${arts.length} ${ok(!missing.length)}`); if (missing.length) { fail++; line('   缺: ' + missing.slice(0, 5).map((a) => a.id).join(',')) }

const series = JSON.parse(readFileSync(join(ROOT, 'links/series.json'), 'utf8'))
const sum = series.reduce((s, g) => s + g.articles.length, 0)
const vols = series.filter((g) => !/全集/.test(g.name))
const volSum = vols.reduce((s, g) => s + g.articles.length, 0)
line(`3) 分卷: ${series.length} 册, 篇数和 ${sum}(分卷 ${volSum})`)
if (sum < arts.length) { line('   ❌ 分卷篇数少于枚举数'); fail++ }
// 分卷必须无重复、无遗漏地覆盖全部内容
if (vols.length) {
  const seenV = new Map(); let dup = 0
  for (const g of vols) for (const a of g.articles) { if (seenV.has(a.id)) dup++; seenV.set(a.id, g.name) }
  const uncovered = arts.filter((a) => !seenV.has(a.id))
  line(`   覆盖: 分卷唯一 id ${seenV.size}/${arts.length}, 重复 ${dup}, 未归卷 ${uncovered.length} ${ok(dup === 0 && uncovered.length === 0)}`)
  if (dup || uncovered.length) { fail++; if (uncovered.length) line('   未归卷示例: ' + uncovered.slice(0, 5).map((a) => a.title.slice(0, 18)).join(' / ')) }
}

line('4) PDF:')
// 新鲜度用“相对源文件”判断：PDF mtime 必须不早于 tmp_body 中最新的源文件（不依赖系统时钟）
let maxSrc = 0
for (const f of body) { try { const m = statSync(join(ROOT, 'tmp_body', f + '.json')).mtimeMs; if (m > maxSrc) maxSrc = m } catch {} }
for (const g of series) {
  const f = readdirSync(join(ROOT, 'pdf')).find((x) => x.endsWith('.pdf') && x.includes(g.name.replace(/[\/:*?"<>|]/g, '-')))
  if (!f) { line(`   ${g.name}: ❌ 无 PDF`); fail++; continue }
  const p = join(ROOT, 'pdf', f)
  let pages = '?'
  try { execSync(`mdimport \"${p}\"`, { stdio: 'ignore' }) } catch {} // 新生成 PDF 需先入索引，否则 mdls 返回 (null)
  try { pages = execSync(`mdls -raw -name kMDItemNumberOfPages "${p}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch {}
  let imgs = 0
  try { imgs = Number(execSync(`grep -ao "/Subtype /Image" "${p}" | wc -l`, { shell: '/bin/bash' }).toString().trim()) } catch {}
  const fresh = statSync(p).mtimeMs >= maxSrc - 60e3
  const noImgOk = process.env.NO_IMG_OK === '1' // 纯文字册可显式放行
  if (!fresh) fail++
  if (imgs === 0 && !noImgOk) { fail++; line(`   ${f}: ⚠ 0 图像对象（该册无图 → 视为失败；纯文字请设 NO_IMG_OK=1）`) }
  line(`   ${f}: ${pages}页, ${imgs}图对象, ${statSync(p).size / 1048576 | 0}MB, 相对源文件:${fresh ? '新' : '旧'} ${ok(fresh && (imgs > 0 || noImgOk))}`)
}

line('5) HTML 中间产物:')
const htmls = readdirSync(join(ROOT, 'pdf/html')).filter((f) => f.startsWith('series-'))
for (const h of htmls.slice(0, 3)) {
  const t = readFileSync(join(ROOT, 'pdf/html', h), 'utf8')
  const imgs = (t.match(/class="artimg"/g) || []).length
  const rows = (t.match(/href="#a-\d+"/g) || []).length
  line(`   ${h}: artimg=${imgs}, toc=${rows}`)
}
line('\n结论:', fail === 0 ? '✅ 通过' : `❌ ${fail} 项异常`)
process.exit(fail === 0 ? 0 : 1)