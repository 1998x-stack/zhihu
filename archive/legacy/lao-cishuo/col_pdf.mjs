#!/usr/bin/env node
/**
 * org_pdf.mjs — 腾讯技术工程机构号：按 17 个系列合并 PDF（出版社式排版）。
 * 用量：node scripts/org_pdf.mjs   （在 links/series.json + tmp_body/*.json 就绪后）
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const ROOT = '/Users/x/Desktop/projects/lao-cishuo-shuihu'
const BODY = join(ROOT, 'tmp_body')
const PDF_DIR = join(ROOT, 'pdf')
const HTML_DIR = join(PDF_DIR, 'html')
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const CHROME_PROFILE = '/tmp/tx-cpdf-blank'
// 知乎图 CDN(pic*.zhimg.com)会拦截 HeadlessChrome UA;必须用真实浏览器 UA 才能让外链图在打印时加载出来
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

mkdirSync(PDF_DIR, { recursive: true })
mkdirSync(HTML_DIR, { recursive: true })

const SERIES_ALL = JSON.parse(readFileSync(join(ROOT, 'links/series.json'), 'utf8')).filter((g) => g.articles.length > 0)
const EXTRA = SERIES_ALL.find((g) => g.name === '综合与其他')
let SERIES = SERIES_ALL.filter((g) => g.name !== '综合与其他')
if (EXTRA) SERIES.push(EXTRA)
// 便于小范围验收：ONLY_SERIES=安全 只 build 名称含“安全”的册
const onlySeries = process.env.ONLY_SERIES
if (onlySeries) SERIES = SERIES.filter((g) => g.name.includes(onlySeries))

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }
function fmtDate(ts) { return ts ? new Date(Number(ts) * (Number(ts) > 1e12 ? 1 : 1000)).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }) : '' }
// 同一张图常同时出现 `_r` 原图与 `_720w` 变体（含 /50/ 前缀）→ 按 basename 去重
const imgKey = (u) => String(u).replace(/[?#].*$/, '').split('/').pop().replace(/_(r|is|b|p|720w)\.(jpe?g|png|webp)$/i, '')
const imgSrc = (u) => /zhimg\.com/.test(u)
  ? String(u).replace(/_(r|is|b|p)\.(jpe?g|png|webp)(\?.*)?$/i, '_720w.$2$3') // 允许尾部 ?query
  : String(u).replace(/#imgIndex=[^)]*$/, '')

function mdToHtml(md) {
  let out = ''
  const lines = String(md || '').split('\n')
  let i = 0
  let lastImg = ''
  const inline = (s) => {
    let x = esc(s)
    x = x.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (m, alt, u) => {
      // zhimg 原图(_r)较大 → 统一 _720w 档；同图双份只保留一张
      const k = imgKey(u)
      if (k && k === lastImg) return ''
      lastImg = k
      return `<img class="artimg" src="${imgSrc(u)}" alt="${alt || '图'}"/>`
    })
    x = x.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    x = x.replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    x = x.replace(/`([^`]+)`/g, '<code>$1</code>')
    x = x.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    return x
  }
  while (i < lines.length) {
    const L = lines[i]
    if (/^\s*```/.test(L)) { const buf = []; i++; while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(lines[i]); i++ } i++; out += '<pre>' + esc(buf.join('\n')) + '</pre>' }
    else if (/^\s*#{1,6}\s/.test(L)) { const m = L.match(/^\s*(#{1,6})\s*(.*)$/); out += `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`; i++ }
    else if (/^\s*---+$/.test(L)) { out += '<hr/>'; i++ }
    else if (/^\s*>\s?/.test(L)) { const buf = []; while (i < lines.length && /^\s*>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++ } out += '<blockquote>' + buf.map(inline).join('<br/>') + '</blockquote>' }
    else if (/^\s*[-*+]\s+/.test(L)) { const buf = []; while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) { buf.push(lines[i].replace(/^\s*[-*+]\s+/, '')); i++ } out += '<ul>' + buf.map((x) => '<li>' + inline(x) + '</li>').join('') + '</ul>' }
    else if (/^\s*\d+[.、]\s+/.test(L)) { const buf = []; let n = 1; while (i < lines.length && /^\s*\d+[.、]\s+/.test(lines[i])) { buf.push(lines[i].replace(/^\s*\d+[.、]\s+/, '')); i++ } out += '<ol>' + buf.map((x) => `<li>${inline(x)}</li>`).join('') + '</ol>' }
    else if (L.trim() === '') { i++ }
    else { const buf = []; while (i < lines.length && lines[i].trim() !== '' && !/^\s*#{1,6}\s/.test(lines[i]) && !/^\s*```/.test(lines[i])) { buf.push(lines[i].trim()); i++ } out += '<p>' + buf.map(inline).join('<br/>') + '</p>' }
  }
  return out
}

const CSS = `
@page { size: A4; margin: 20mm 17mm 19mm 17mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family:"PingFang SC","Hiragino Sans GB","Songti SC",sans-serif; color:#2a2420; background:#fffdf9; line-height:1.86; font-size:10.8pt; margin:0; }
.cover { text-align:center; padding:30mm 8mm 0; break-after:page; }
.cover .eyebrow { font-size:10pt; letter-spacing:5px; color:#9c3b2f; margin-bottom:9mm; }
.cover h1 { font-family:"Songti SC","STSong",serif; font-size:33pt; color:#5b1a12; margin:4mm 0 2mm; }
.cover .rule { width:44mm; height:2px; background:#9c3b2f; margin:9mm auto; }
.cover .sub { font-size:12.5pt; color:#4b4136; }
.cover .sub b { color:#9c3b2f; font-size:15.5pt; }
.cover .chips { margin-top:15mm; }
.cover .chip { display:inline-block; border:1px solid #d8a86a; border-radius:999px; padding:2.2mm 6mm; margin:0 2mm; font-size:9.5pt; color:#7c4a3a; background:#f7efe4; }
.cover .meta { margin-top:22mm; color:#8a8178; font-size:9.5pt; line-height:2.1; }
.cover .foot { margin-top:14mm; color:#a89e92; font-size:9.5pt; }
.toc { padding-top:4mm; }
.toc h2 { font-family:"Songti SC",serif; font-size:20pt; color:#5b1a12; border-bottom:2px solid #d8a86a; padding-bottom:5mm; margin:0 0 6mm; letter-spacing:2px; }
.toc .row { display:flex; align-items:baseline; padding:2mm 0; border-bottom:1px dotted #cfd9e4; color:#333; text-decoration:none; }
.toc .tnum { width:12mm; color:#9c3b2f; font-weight:700; font-size:10pt; }
.toc .ttitle { flex:1; font-size:10.8pt; }
.article { break-before:page; }
.article .mhead { border-bottom:2px solid #9c3b2f; padding-bottom:5.5mm; margin-bottom:8mm; }
.article .chip { display:inline-block; background:#9c3b2f; color:#fff; border-radius:999px; min-width:12mm; text-align:center; padding:1.4mm 0; font-size:10pt; font-weight:700; }
.article h1.title { font-family:"Songti SC","STSong",serif; font-size:18.5pt; line-height:1.5; color:#5b1a12; margin:4.5mm 0 3mm; }
.article .meta { color:#93897c; font-size:9pt; }
.article .meta b { color:#4e443a; font-weight:600; }
.article p { text-indent:2em; margin:0 0 3.4mm 0; text-align:justify; orphans:3; widows:3; }
.article .artimg { max-width:100%; height:auto; display:block; margin:4mm auto; break-inside:avoid; }
.article .notepic { color:#9a908a; font-size:9pt; }
.article h2 { font-family:"Songti SC",serif; font-size:14.5pt; color:#8c2f1f; border-left:4px solid #9c3b2f; padding-left:3.5mm; margin:10mm 0 4mm; break-after:avoid; }
.article h3 { font-size:12.5pt; margin:7mm 0 3mm; break-after:avoid; }
.article blockquote { border-left:4px solid #d8a86a; background:#faf3e6; color:#5a4634; margin:4mm 0; padding:3mm 3.5mm; }
.article pre { background:#f2f0ea; border:1px solid #e3dfd4; border-radius:3px; padding:4mm; font-size:8.6pt; line-height:1.5; white-space:pre-wrap; word-break:break-all; margin:4mm 0; break-inside:avoid; }
.article code { background:#f2f0ea; color:#8b3a1e; padding:0 1.5mm; border-radius:2px; font-size:9.2pt; }
.article a { color:#9c3b2f; text-decoration:none; }
.article ul, .article ol { margin:3mm 0; padding-left:7mm; }
.article li { margin:1.2mm 0; }
.article hr { border:0; border-top:1px dotted #cfc9bc; margin:6mm 0; }
.article .src { margin-top:11mm; padding-top:4mm; border-top:1px solid #ddd6c9; color:#93897c; font-size:8.8pt; line-height:2; }
.article .src a { color:#9c3b2f; }
`

function coverHtml(name, count, label) {
  return `<div class="cover">
  <div class="eyebrow">知 乎 专 栏 · 老 慈 说 水 浒 · 文 章 合 集</div>
  <h1>${esc(name)}</h1>
  <div class="rule"></div>
  <div class="sub">共 <b>${count}</b> 篇 ${label ? '· ' + label : ''}</div>
  <div class="chips"><span class="chip">专栏 · 老慈说水浒</span><span class="chip">A4 · 目录可点击跳转</span></div>
  <div class="meta">收录日期：${new Date().toLocaleDateString('zh-CN')}<br/>原文：zhihu.com/column/c_1088745963723710464<br/>本文档仅供个人学习与研究整理 · 版权归原作者</div>
  <div class="foot">目录见下页</div>
</div>`
}

function tocHtml(arts) {
  const rows = arts.map((a, i) => `<a class="row" href="#a-${i}"><span class="tnum">${String(i + 1).padStart(2, '0')}</span><span class="ttitle">${esc(a.title)}</span></a>`).join('\n')
  return `<div class="toc"><h2>本册目录</h2>${rows}</div>`
}

function artHtml(a, i) {
  let md = ''
  try { md = JSON.parse(readFileSync(join(BODY, a.id + '.json'), 'utf8')).md || '' } catch { md = '（正文缺失）' }
  const metaBits = []
  if (a.created) metaBits.push(`发布 <b>${fmtDate(a.created)}</b>`)
  if (a.vote) metaBits.push(`赞同 ${a.vote}`)
  if (a.author) metaBits.push(`作者 ${esc(a.author)}`)
  metaBits.push('专栏 老慈说水浒')
  const src = a.url ? `<div class="src">原文：<a href="${esc(a.url)}">${esc(a.url)}</a></div>` : ''
  return `
<div class="article" id="a-${i}">
  <div class="mhead">
    <span class="chip">第 ${i + 1} 篇</span>
    <h1 class="title">${esc(a.title)}</h1>
    <div class="meta">${metaBits.join('　·　')}</div>
  </div>
  ${mdToHtml(md)}
  ${src}
</div>`
}

function renderPdf(html, pdf) {
  return new Promise((resolve, reject) => {
    // 关键：先删旧文件，否则"文件存在=>成功"会把上一版当成功
    try { rmSync(pdf, { force: true }) } catch {}
    const p = spawn(CHROME, [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      `--user-agent=${UA}`,
      `--user-data-dir=${CHROME_PROFILE}`,
      '--no-pdf-header-footer', '--virtual-time-budget=45000', '--print-to-pdf=' + pdf,
      'file://' + html,
    ], { stdio: 'ignore' })
    const t0 = Date.now()
    let did = false
    const int = setInterval(() => {
      try { if (existsSync(pdf) && statSync(pdf).size > 1000) { clearInterval(int); if (!did) { did = true; p.kill('SIGKILL') } resolve(); return } } catch {}
      if (Date.now() - t0 > 5400000) { clearInterval(int); if (!did) { did = true; p.kill('SIGKILL') } reject(new Error('timeout ' + pdf)) }
    }, 400)
  })
}

async function buildAll() {
  const built = []
  let total = 0
  for (let gi = 0; gi < SERIES.length; gi++) {
    const g = SERIES[gi]
    const arts = g.articles
      .map((x) => ({ ...x, have: (() => { try { const b = JSON.parse(readFileSync(join(BODY, x.id + '.json'), 'utf8')); return { have: true, created: b.created || x.updated, author: b.author } } catch { return { have: false } } })() }))
      .filter((x) => x.have.have)
      .map((x) => ({ ...x, created: x.have.created, author: x.have.author }))
    if (!arts.length) continue
    total += arts.length
    const inner = coverHtml(g.name, arts.length, arts.length === g.articles.length ? '' : `实收 ${arts.length}`) + tocHtml(arts) + arts.map((a, i) => artHtml(a, i)).join('\n')
    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><style>${CSS}</style></head><body>${inner}</body></html>`
    const htmlFile = join(HTML_DIR, `series-${String(gi + 1).padStart(2, '0')}.html`)
    writeFileSync(htmlFile, html, 'utf8')
    const fname = `${String(gi + 1).padStart(2, '0')}-${g.name.replace(/[\\/:*?"<>|]/g, '-')}.pdf`
    try {
      await renderPdf(htmlFile, join(PDF_DIR, fname))
      built.push({ name: g.name, count: arts.length, file: fname })
      console.log('PDF ->', fname)
    } catch (e) { console.warn('SKIP', fname, e.message) }
  }
  const idxHtml = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/>
<style>@page{size:A4;margin:18mm}body{font-family:"PingFang SC","Songti SC",serif;color:#20262e;line-height:1.9;background:#fffdf9}
h1{font-family:"Songti SC",serif;font-size:24pt;color:#5b1a12;border-bottom:3px solid #8c2f1f;padding-bottom:6mm}
.meta{color:#6a7a8c;font-size:10pt;margin-top:4mm}
table{width:100%;border-collapse:collapse;margin-top:8mm;font-size:10.5pt}
th{background:#9c3b2f;color:#fff;padding:2.6mm 3mm;text-align:left}td{border-bottom:1px solid #dce4ec;padding:2.4mm 3mm}
tr.total td{font-weight:700;border-top:2px solid #9c3b2f}
a{color:#9c3b2f;text-decoration:none}.note{color:#9a8a75;font-size:9pt;margin-top:10mm}
</style></head><body>
<h1>腾讯技术工程 · 文章合集（${total} 篇 / ${built.length} 系列）</h1>
<div class="meta">机构号：腾讯技术工程 · 知乎 org/teng-xun-ji-zhu-gong-cheng/posts · 收录 ${total} 篇</div>
<table><tr><th>#</th><th>系列</th><th>篇数</th><th>文件</th></tr>
${built.map((b, i) => `<tr><td>${i + 1}</td><td>${esc(b.name)}</td><td>${b.count}</td><td>${esc(b.file)}</td></tr>`).join('')}
<tr class="total"><td></td><td>合计</td><td>${total}</td><td></td></tr></table>
<p class="note">每册=封面→本册目录(可点选跳页)→各篇正文(首行缩进/两端对齐/章节色标)。版权归原作者。</p>
</body></html>`
  const idxFile = join(HTML_DIR, '00-index.html')
  writeFileSync(idxFile, idxHtml, 'utf8')
  await renderPdf(idxFile, join(PDF_DIR, '00-系列总览.pdf'))
  console.log('  -> 00-系列总览.pdf')
}
buildAll().then(() => console.log('done')).catch((e) => { console.error('FATAL', e.message); process.exit(1) })