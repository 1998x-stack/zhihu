// lib/report.mjs — 强制心跳 + 交付验收（两个都是本次反馈的直接产物）
//  · 心跳：用户在被问"进展如何"3 次 → 规定所有长任务 ≤4s 必须打印一行
//  · 验收：断言而非打印（无图=失败、分卷漏=失败、产物旧=失败）
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { readFileSync as rf } from 'node:fs'
import { imgKey } from './md.mjs'

export function heartbeat(label, everyMs = 4000) {
  const t0 = Date.now()
  const counters = {}
  let timer = null
  const render = (extra) => {
    const s = ((Date.now() - t0) / 1000).toFixed(0)
    const kv = Object.entries(counters).map(([k, v]) => (k === '__status' ? String(v) : `${k}=${v}`)).join(' ')
    console.log(`  ⏱ ${label} ${s}s ${kv}${extra ? ' | ' + extra : ''}`)
  }
  console.log(`▶ ${label} 开始`)
  timer = setInterval(() => render(), everyMs)
  return {
    // set(key, value) 保留计数语义；单参数形式表示「当前状态」，覆盖而非追加（否则日志无限膨胀）
    set(k, v) {
      if (v === undefined) { counters.__status = k } else { delete counters.__status; counters[k] = v }
      render()
    },
    tick(extra) { render(extra) },
    stop(msg) { if (timer) clearInterval(timer); timer = null; console.log(`■ ${label} 结束 ${((Date.now() - t0) / 1000).toFixed(0)}s${msg ? ' · ' + msg : ''}`) },
    elapsed: () => ((Date.now() - t0) / 1000),
  }
}

const ok = (b) => (b ? '✅' : '❌')
const sh = (cmd) => { try { return execSync(cmd, { shell: '/bin/bash', stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' } }

/** PDF 页数：直接解析 /Count（不依赖 Spotlight —— /tmp 等路径 mdls 永远返回 null） */
export function pdfPages(path) {
  try {
    const s = rf(path, 'latin1')
    const counts = [...s.matchAll(/\/Count\s+(\d+)/g)].map((m) => +m[1])
    if (counts.length) return { pages: Math.max(...counts), est: false }
    const pages = [...s.matchAll(/\/Type\s*\/Page[^s]/g)].length
    return { pages, est: true }
  } catch { return { pages: 0, est: true } }
}

function expectedImgs(root, entry) {
  const keys = new Set()
  let occ = 0
  for (const a of (entry && entry.articles) || []) {
    const f = join(root, 'tmp_body', a.id + '.json')
    if (!existsSync(f)) continue
    let body = null
    try { body = JSON.parse(readFileSync(f, 'utf8')) } catch { continue }
    const md = body.md || ''
    // 只统计**渲染器真能转成图**的引用：mdToHtml 只认 http(s)，内联 data:image/svg+xml 这类不会产出图注，
    // 若把它们算进期望值，验收会永远差几个（实测职场卷 651 vs 649，就是两条 data-URI）
    for (const m of md.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)/g)) { if (/zhihu\.com\/equation/i.test(m[1])) continue; keys.add(imgKey(m[1])); occ++ }
    for (const m of md.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) { keys.add(imgKey(m[1])); occ++ }
  }
  return { unique: keys.size, occ }
}

export function verifyProject(root, opts = {}) {
  // 图片体例是项目级开关（job.json.images）：'embed' 内嵌真图 / 'links' 只出图注+链接。
  // 之前只有 NO_IMG_OK 环境变量，那是"整条断言全部放行"，等于没有门。
  const IMG_MODE = opts.images === 'links' ? 'links' : 'embed'
  const IMG_CLASS = IMG_MODE === 'links' ? 'class="imgref"' : 'class="artimg"'
  const lines = []; const fails = []
  const say = (t) => { lines.push(t); console.log(t) }
  const A = (cond, msg) => { if (!cond) { fails.push(msg); } return ok(cond) }

  const ap = join(root, 'links/articles.json')
  if (!existsSync(ap)) { say('❌ 缺 links/articles.json'); return { ok: false, fails: ['no articles.json'], lines } }
  const arts = JSON.parse(readFileSync(ap, 'utf8'))
  const ids = new Set(arts.map((a) => String(a.id)))
  say(`1) 枚举 ${arts.length} 条，唯一 ${ids.size} ${A(ids.size === arts.length, 'articles 有重复 id')}`)

  const missing = arts.filter((a) => !existsSync(join(root, 'tmp_body', a.id + '.json')))
  // 正文为空的条目同样算失败：只判文件存在时，一个 {"md":""} 的坏文件能让"覆盖 6000/6000 ✅"变成谎话
  const emptyBody = arts.filter((a) => {
    try {
      const b = JSON.parse(readFileSync(join(root, 'tmp_body', a.id + '.json'), 'utf8'))
      return !String(b.md || '').trim()
    } catch { return false }
  })
  say(`2) 正文覆盖 ${arts.length - missing.length}/${arts.length} ${A(!missing.length, '正文缺失 ' + missing.length + ' 篇')}${emptyBody.length ? ` · 空正文 ${emptyBody.length} 篇 ` + A(false, '正文为空 ' + emptyBody.length + ' 篇') : ''}`)
  if (missing.length) say('   缺: ' + missing.slice(0, 6).map((a) => a.id).join(','))

  const mp = join(root, 'links/enumerate_meta.json')
  if (existsSync(mp)) {
    const meta = JSON.parse(readFileSync(mp, 'utf8'))
    say(`2b) 枚举完整性: 端点自报 ${meta.totals || '(无)'} / 采集 ${meta.collected} / 归档 ${meta.kept} (limit=${meta.limit})${meta.sampled ? ' [feed 抽样]' : ''} ${A(!meta.truncated, `少归档：端点自报 ${meta.totals} 条，实际只归档 ${meta.kept} 条 —— 调大 limit 后重跑 links`)}`)
  }

  // 2c) 两条"看得见但不拦路"的口径：赞数覆盖 与 原文链接形态。
  //     feed 抽样本来就拿不到精确赞数，so 不设硬断言；但可见性必须有，否则"赞数全 0 的成品"会被静默验收通过。
  {
    const voted = arts.filter((a) => Number(a.voteup) > 0).length
    const stale = arts.filter((a) => { // 正文里的赞数与 articles.json 脱钩（回填只改了清单）
      try { const b = JSON.parse(readFileSync(join(root, 'tmp_body', a.id + '.json'), 'utf8')); return Number(a.voteup) > 0 && !Number(b.voteup) } catch { return false }
    }).length
    say(`2c) 赞同数覆盖 ${voted}/${arts.length}${voted < arts.length ? '（列表接口不给赞数 —— 用 zh votes 回填）' : ''}${stale ? ` · 正文副本缺赞数 ${stale} 篇（PDF 正确，正文不同步）` : ''}`)
    const apiUrl = arts.filter((a) => /\/api\/v4\//.test(String(a.url || ''))).length
    say(`2d) 原文链接 ${arts.length - apiUrl}/${arts.length} 为可打开页面${apiUrl ? ` · ${apiUrl} 条仍是 API 端点（zh urls 可离线修复）` : ''} ${A(apiUrl === 0, `${apiUrl} 条原文链接是 /api/v4/ 端点，PDF 里点开会 403 —— 跑 zh urls 后重建`)}`)
  }

  const sp = join(root, 'links/series.json')
  let series = []
  if (existsSync(sp)) {
    series = JSON.parse(readFileSync(sp, 'utf8'))
    const vols = series.filter((g) => !/全集|总览/.test(g.name))
    const seen = new Map(); let dup = 0
    for (const g of vols) for (const a of g.articles) { if (seen.has(String(a.id))) dup++; seen.set(String(a.id), g.name) }
    const uncovered = arts.filter((a) => !seen.has(String(a.id)))
    say(`3) 分卷 ${series.length} 册（分卷 ${vols.length}）· 覆盖 ${seen.size}/${arts.length} · 重复 ${dup} · 未归卷 ${uncovered.length} ${A(dup === 0 && uncovered.length === 0, '分卷重复或漏卷')}`)
  } else { say('❌ 缺 links/series.json'); fails.push('no series.json') }

  // 3b) 来源对账：每个源的「落盘 - 合并时剔除」必须等于「入册」，否则就是真丢件
  const auditPath = join(root, 'links/audit.json')
  if (existsSync(auditPath)) {
    try {
      const au = JSON.parse(readFileSync(auditPath, 'utf8'))
      const bad = (au.sources || []).filter((s) => s.l3eq4 === false)
      const l4sum = (au.sources || []).reduce((n, s) => n + (s.L4 || 0), 0)
      // 断言的是两件事，不是"逐源之和 == 本数"（跨源合并的条目会被两个源各认领一次，本就大于本数）：
      //   ① 每个源各自平账：落盘 - 合并剔除 == 入册
      //   ② 没有孤儿：每条都必须归属 9 个源中的至少一个
      const keys = (au.sources || []).map((s) => s.key)
      const orphan = arts.filter((a) => ![a.source, ...(a.sources || [])].some((k) => keys.includes(k))).length
      say(`3b) 来源对账 ${au.sources.length} 源 · 逐源认领合计 ${l4sum}（含跨源重复）· 孤儿 ${orphan} · 未解释缺口 ${au.unknownTotal}${bad.length ? ' · ❌ ' + bad.map((s) => s.label).join(',') : ''} ${A(bad.length === 0 && orphan === 0, '来源对账不平：' + (bad.length ? bad.map((s) => s.label + ' 落盘' + s.L3 + '-剔除≠入册' + s.L4).join('; ') : '') + (orphan ? ' · 孤儿条目 ' + orphan : ''))}`)
      if (au.unknownTotal) say('    ⚠ 未解释缺口 ' + au.unknownTotal + ' 条（详见 AUDIT.md：属采集中间态已删、需回源重枚举）')
    } catch (e) { say('3b) 来源对账：audit.json 解析失败 ' + e.message) }
  } else say('3b) 来源对账：未生成 audit.json（跑 node scripts/project/audit-sources.mjs）')

  // 产物新鲜度：PDF 必须不早于 tmp_body 最新源文件（不依赖系统时钟，规避 Spotlight/时区坑）
  let maxSrc = 0
  for (const f of (existsSync(join(root, 'tmp_body')) ? readdirSync(join(root, 'tmp_body')) : [])) {
    try { const m = statSync(join(root, 'tmp_body', f)).mtimeMs; if (m > maxSrc) maxSrc = m } catch {}
  }
  // 清单也是源：改过 titles/urls/voteup 或重跑过 classify --write 之后，旧 PDF 必须被判「旧」。
  // 只比 tmp_body 会漏掉这类"正文没变、清单变了"的情况（zh urls 修完链接却不重建就是这么漏的）。
  for (const rel of ['links/articles.json', 'links/series.json']) {
    try { const m = statSync(join(root, rel)).mtimeMs; if (m > maxSrc) maxSrc = m } catch {}
  }
  const pdfDir = join(root, 'pdf')
  const pdfs = existsSync(pdfDir) ? readdirSync(pdfDir).filter((f) => f.endsWith('.pdf')) : []
  say(`4) PDF ${pdfs.length} 个`)
  let noImg = 0
  for (const f of pdfs) {
    const p = join(pdfDir, f)
    const pg = pdfPages(p)
    // 注意：这里必须是 let —— 用 const 时落在 /Count 解析失败的分支会抛
    // TypeError: Assignment to constant variable，把整份验收输出吞成一行栈，一册异常变成整轮不可读。
    let pages = pg.pages ? pg.pages + (pg.est ? '(估)' : '') : '?'
    if (!/^\d+$/.test(pages)) { // 兜底：count /Type /Page（排除 /Pages）
      pages = sh(`grep -ao "/Type /Page[^s]" "${p}" | wc -l`).trim() + '(估)'
    }
    const imgs = Number(sh(`grep -ao "/Subtype /Image" "${p}" | wc -l`) || 0)
    const fresh = statSync(p).mtimeMs >= maxSrc - 60e3
    const NO_IMG_OK = process.env.NO_IMG_OK === '1'
    // 图片断言看"源里有图、成品没图"，而不是"成品必须至少有图" —— 纯文字分卷是合法内容
    const idx = Number(String(f).slice(0, 2)) - 1
    const isOverview = /总览/.test(f)
    const expObj = isOverview ? { unique: 0, occ: 0 } : expectedImgs(root, series[idx])
    const exp = expObj.unique
    const htmlPath = join(pdfDir, 'html', 'series-' + String(idx + 1).padStart(2, '0') + '.html')
    const rendered = existsSync(htmlPath) ? (readFileSync(htmlPath, 'utf8').split(IMG_CLASS).length - 1) : 0
    if (exp > 0 && rendered === 0) noImg++
    if (IMG_MODE === 'embed' && rendered > 0 && imgs === 0) noImg++
    // 双边约束：渲染数不能少于「唯一图片数」（丢图），也不能多于「引用总数」（凭空造图）
    const imgOk = NO_IMG_OK || isOverview || (expObj.occ === 0 ? rendered === 0 : rendered >= expObj.unique && rendered <= expObj.occ)
    const expTxt = expObj.occ === 0 ? '0' : `${expObj.unique}–${expObj.occ}`
    // 失败原因必须说清是哪一个：混在一起会把"清单改过、PDF 过期"误报成"图片丢失"（实测踩过，浪费排查时间）
    const why = !fresh ? '已过期（articles/series 或正文比 PDF 新 → 重建）'
      : `图片丢失（期望 ${exp} / 渲染 ${rendered} / PDF 图像对象 ${imgs}）`
    say(`   ${f}: ${pages}页 ${imgs}图 ${fresh ? '新' : '旧'} 源图期望 ${exp} · 渲染 ${rendered} ${A(fresh && imgOk, `${f} ${why}`)}`)
  }
  if (noImg) say(`   ⚠ ${noImg} 册无任何图像对象（纯文字可设 NO_IMG_OK=1 放行）`)

  // 目录锚点数 == 篇数（抽查第一册 HTML）
  const hd = join(pdfDir, 'html')
  if (existsSync(hd)) {
    const files = readdirSync(hd).filter((f) => /^series-/.test(f)).sort()
    let tocBad = 0
    for (let i = 0; i < files.length; i++) {
      const t = readFileSync(join(hd, files[i]), 'utf8')
      const rows = (t.match(/href="#a-\d+"/g) || []).length
      const imgs = t.split(IMG_CLASS).length - 1
      // 用文件名里的编号定位分卷：buildSeries 会跳过空卷但编号仍按原序号，
      // 用数组下标 i 取 series[i] 会让"跳过一次"之后每一册都误报目录不一致
      const nn = Number(String(files[i]).replace(/\D+/g, ''))
      const entry = series[nn - 1] || series[i]
      const expect = (entry && entry.articles ? entry.articles : []).filter((a) => existsSync(join(root, 'tmp_body', a.id + '.json'))).length
      const okRow = rows > 0 && rows === expect
      if (!okRow) tocBad++
      say(`5) ${files[i]}: 目录 ${rows}/${expect} 条，图片 ${imgs} 张 ${A(okRow, files[i] + ' 目录与篇数不一致')}`)
    }
    if (!tocBad) say('   目录锚点数与各册篇数一致 ✅')
  }
  for (const f of ['README.md', 'index.csv']) say(`6) 交付物 ${f} ${A(existsSync(join(root, f)), '缺 ' + f)}`)
  say(`\n结论: ${fails.length === 0 ? '✅ 通过' : '❌ ' + fails.length + ' 项异常 → ' + fails.slice(0, 3).join('; ')}`)
  return { ok: fails.length === 0, fails, lines }
}