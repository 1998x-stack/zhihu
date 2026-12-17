// templates/build_pdf.mjs — 由 links/series.json 生成「封面→可点目录→正文」的系列 PDF（正文图片真实嵌入）
// 用法: 在项目根运行  node templates/build_pdf.mjs
// 输入: links/series.json = [{ name, articles:[{id,title,url,created,updated}] }]；tmp_body/<id>.json = {title,author,md,...}
// 输出: pdf/NN-<系列>.pdf + pdf/00-系列总览.pdf + pdf/html/*.html
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { spawn } from 'node:child_process'

const ROOT = process.cwd()
const BODY = join(ROOT, 'tmp_body')
const PDF_DIR = join(ROOT, 'pdf')
const HTML_DIR = join(PDF_DIR, 'html')
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PROFILE = join('/tmp', 'zh-archive-pdf-' + (process.env.PDF_TAG || 'p1'))
// ⚠ 关键：headless 默认 UA 是 HeadlessChrome，知乎图 CDN 会 567/挂死 → 必须伪装真实浏览器 UA
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
// 主题（改这里换配色；默认「朱砂红金」，科技/机构可用蓝系 #1f6fb4 / #16314c / #eef5fb）
const THEME = {
  ac: '#1f6fb4', ac2: '#2b7cbb', dark: '#16314c', soft: '#eef5fb',
  quote: '#eaf3fb', quoteBd: '#9fc3e0', code: '#f4f6f8',
}
mkdirSync(PDF_DIR, { recursive: true }); mkdirSync(HTML_DIR, { recursive: true })

const SERIES = JSON.parse(readFileSync(join(ROOT, 'links/series.json'), 'utf8')).filter((g) => g.articles.length > 0)
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const fmtDate = (ts) => ts ? new Date(Number(ts) * (Number(ts) > 1e12 ? 1 : 1000)).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }) : ''
// 图片 URL 归一化：知乎同一张图常同时给出 `_r` 原图与 `_720w` 变体（甚至 /50/ 前缀），需按 basename 去重
const imgKey = (u) => String(u).replace(/[?#].*$/, '').split('/').pop().replace(/_(r|is|b|p|720w)\.(jpe?g|png|webp)$/i, '')
const imgSrc = (u) => /zhimg\.com/.test(u)
  ? String(u).replace(/_(r|is|b|p)\.(jpe?g|png|webp)(\?.*)?$/i, '_720w.$2$3') // ⚠ 必须允许 ?query 在尾部
  : String(u).replace(/#imgIndex=[^)]*$/, '')                                    // 微信 mmbiz：剥 #imgIndex，其他原样

function mdToHtml(md) {
  let out = ''; const lines = String(md || '').split('\n'); let i = 0
  let lastImg = '' // 相邻重复图去重（知乎 data-original + src 双份）
  const inline = (s) => {
    let x = esc(s)
    x = x.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (m, alt, u) => {
      const k = imgKey(u)
      if (k && k === lastImg) return ''   // 同图双份：只保留第一张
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
    if (/^\s*```/.test(L)) { const b = []; i++; while (i < lines.length && !/^\s*```/.test(lines[i])) { b.push(lines[i]); i++ } i++; out += '<pre>' + esc(b.join('\n')) + '</pre>' }
    else if (/^\s*#{1,6}\s/.test(L)) { const m = L.match(/^\s*(#{1,6})\s*(.*)$/); out += `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`; i++ }
    else if (/^\s*---+$/.test(L)) { out += '<hr/>'; i++ }
    else if (/^\s*>\s?/.test(L)) { const b = []; while (i < lines.length && /^\s*>\s?/.test(lines[i])) { b.push(lines[i].replace(/^\s*>\s?/, '')); i++ } out += '<blockquote>' + b.map(inline).join('<br/>') + '</blockquote>' }
    else if (/^\s*[-*+]\s+/.test(L)) { const b = []; while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) { b.push(lines[i].replace(/^\s*[-*+]\s+/, '')); i++ } out += '<ul>' + b.map((x) => '<li>' + inline(x) + '</li>').join('') + '</ul>' }
    else if (/^\s*\d+[.、]\s+/.test(L)) { const b = []; while (i < lines.length && /^\s*\d+[.、]\s+/.test(lines[i])) { b.push(lines[i].replace(/^\s*\d+[.、]\s+/, '')); i++ } out += '<ol>' + b.map((x) => `<li>${inline(x)}</li>`).join('') + '</ol>' }
    else if (L.trim() === '') { i++ }
    else { const b = []; while (i < lines.length && lines[i].trim() !== '' && !/^\s*#{1,6}\s/.test(lines[i]) && !/^\s*```/.test(lines[i])) { b.push(lines[i].trim()); i++ } out += '<p>' + b.map(inline).join('<br/>') + '</p>' }
  }
  return out
}

const CSS = `
@page { size: A4; margin: 20mm 17mm 19mm 17mm; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family:"PingFang SC","Hiragino Sans GB","Songti SC",sans-serif; color:#2a2420; background:#fffdf9; line-height:1.86; font-size:10.8pt; margin:0; }
.cover { text-align:center; padding:30mm 8mm 0; break-after:page; }
.cover .eyebrow { font-size:10pt; letter-spacing:5px; color:${THEME.ac}; margin-bottom:9mm; }
.cover h1 { font-family:"Songti SC","STSong",serif; font-size:33pt; color:${THEME.dark}; margin:4mm 0 2mm; }
.cover .rule { width:44mm; height:2px; background:${THEME.ac}; margin:9mm auto; }
.cover .sub { font-size:12.5pt; color:#4b4136; } .cover .sub b { color:${THEME.ac}; font-size:15.5pt; }
.cover .meta { margin-top:22mm; color:#8a8178; font-size:9.5pt; line-height:2.1; }
.toc { padding-top:4mm; } .toc h2 { font-family:"Songti SC",serif; font-size:20pt; color:${THEME.dark}; border-bottom:2px solid ${THEME.quoteBd}; padding-bottom:5mm; margin:0 0 6mm; letter-spacing:2px; }
.toc .row { display:flex; align-items:baseline; padding:2mm 0; border-bottom:1px dotted #cfd9e4; color:#333; text-decoration:none; }
.toc .tnum { width:12mm; color:${THEME.ac}; font-weight:700; font-size:10pt; } .toc .ttitle { flex:1; font-size:10.8pt; }
.article { break-before:page; } .article .mhead { border-bottom:2px solid ${THEME.ac}; padding-bottom:5.5mm; margin-bottom:8mm; }
.article .chip { display:inline-block; background:${THEME.ac}; color:#fff; border-radius:999px; min-width:12mm; text-align:center; padding:1.4mm 0; font-size:10pt; font-weight:700; }
.article h1.title { font-family:"Songti SC","STSong",serif; font-size:18.5pt; line-height:1.5; color:${THEME.dark}; margin:4.5mm 0 3mm; }
.article .meta { color:#93897c; font-size:9pt; } .article .meta b { color:#4e443a; font-weight:600; }
.article p { text-indent:2em; margin:0 0 3.4mm 0; text-align:justify; orphans:3; widows:3; }
.article .artimg { max-width:100%; height:auto; display:block; margin:4mm auto; break-inside:avoid; }
.article h2 { font-family:"Songti SC",serif; font-size:14.5pt; color:${THEME.ac}; border-left:4px solid ${THEME.ac}; padding-left:3.5mm; margin:10mm 0 4mm; break-after:avoid; }
.article h3 { font-size:12.5pt; margin:7mm 0 3mm; break-after:avoid; }
.article blockquote { border-left:4px solid ${THEME.quoteBd}; background:${THEME.quote}; color:#5a4634; margin:4mm 0; padding:3mm 3.5mm; }
.article pre { background:${THEME.code}; border:1px solid #e3dfd4; border-radius:3px; padding:4mm; font-size:8.6pt; line-height:1.5; white-space:pre-wrap; word-break:break-all; margin:4mm 0; break-inside:avoid; }
.article code { background:${THEME.code}; color:#8b3a1e; padding:0 1.5mm; border-radius:2px; font-size:9.2pt; }
.article a { color:${THEME.ac}; text-decoration:none; } .article ul, .article ol { margin:3mm 0; padding-left:7mm; } .article li { margin:1.2mm 0; }
.article .src { margin-top:11mm; padding-top:4mm; border-top:1px solid #ddd6c9; color:#93897c; font-size:8.8pt; line-height:2; }
`

function coverHtml(name, count, label) {
  return `<div class="cover"><div class="eyebrow">知 乎 高 赞 精 选 · 赞 同 超 过 1000</div><h1>${esc(name)}</h1><div class="rule"></div>
  <div class="sub">共 <b>${count}</b> 篇${label ? ' · ' + label : ''}</div>
  <div class="meta">收集日期：${new Date().toLocaleDateString('zh-CN')}<br/>本文档仅供个人学习与研究整理 · 版权归原作者</div></div>`
}
function tocHtml(arts) {
  return `<div class="toc"><h2>本册目录</h2>${arts.map((a, i) => `<a class="row" href="#a-${i}"><span class="tnum">${String(i + 1).padStart(2, '0')}</span><span class="ttitle">${esc(a.title)}</span></a>`).join('')}</div>`
}
function artHtml(a, i) {
  let md = ''
  try { md = JSON.parse(readFileSync(join(BODY, a.id + '.json'), 'utf8')).md || '' } catch { md = '（正文缺失）' }
  const bits = []
  if (a.voteup) bits.push(`👍 <b>${Number(a.voteup).toLocaleString('en-US')}</b> 赞同`)
  if (a.author) bits.push(esc(a.author))
  if (a.created) bits.push(`发布 <b>${fmtDate(a.created)}</b>`)
  return `<div class="article" id="a-${i}"><div class="mhead"><span class="chip">第 ${i + 1} 篇</span><h1 class="title">${esc(a.title)}</h1><div class="meta">${bits.join('　·　')}</div></div>
  ${mdToHtml(md)}${a.url ? `<div class="src">原文：<a href="${esc(a.url)}">${esc(a.url)}</a></div>` : ''}</div>`
}

function renderPdf(html, pdf) {
  return new Promise((resolve, reject) => {
    try { rmSync(pdf, { force: true }) } catch {} // ⚠ 必须：否则"文件存在=成功"会把旧版当新成功
    const p = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', `--user-agent=${UA}`, `--user-data-dir=${PROFILE}`,
      '--no-pdf-header-footer', '--virtual-time-budget=45000', '--print-to-pdf=' + pdf, 'file://' + html], { stdio: 'ignore' })
    const t0 = Date.now()
    const int = setInterval(() => {
      try { if (existsSync(pdf) && statSync(pdf).size > 1000) { clearInterval(int); p.kill('SIGKILL'); resolve(); return } } catch {}
      if (Date.now() - t0 > 5400000) { clearInterval(int); p.kill('SIGKILL'); reject(new Error('timeout ' + pdf)) } // 90min 上限
    }, 400)
  })
}

async function main() {
  let total = 0
  for (let gi = 0; gi < SERIES.length; gi++) {
    const g = SERIES[gi]
    const arts = g.articles.filter((a) => existsSync(join(BODY, a.id + '.json')))
    if (!arts.length) { console.log('SKIP(empty)', g.name); continue }
    total += arts.length
    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><style>${CSS}</style></head><body>${coverHtml(g.name, arts.length)}${tocHtml(arts)}${arts.map((a, i) => artHtml(a, i)).join('\n')}</body></html>`
    const hf = join(HTML_DIR, `series-${String(gi + 1).padStart(2, '0')}.html`)
    writeFileSync(hf, html, 'utf8')
    const fn = `${String(gi + 1).padStart(2, '0')}-${g.name.replace(/[\\/:*?"<>|]/g, '-')}.pdf`
    try { await renderPdf(hf, join(PDF_DIR, fn)); console.log('PDF ->', fn) } catch (e) { console.warn('SKIP', fn, e.message) }
  }
  // 总览
  const idx = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><style>@page{size:A4;margin:18mm}body{font-family:"PingFang SC","Songti SC",serif;color:#20262e;line-height:1.9;background:#fffdf9}
h1{font-size:24pt;color:${THEME.dark};border-bottom:3px solid ${THEME.ac};padding-bottom:6mm}table{width:100%;border-collapse:collapse;margin-top:8mm;font-size:10.5pt}
th{background:${THEME.ac};color:#fff;padding:2.6mm 3mm;text-align:left}td{border-bottom:1px solid #dce4ec;padding:2.4mm 3mm}tr.total td{font-weight:700;border-top:2px solid ${THEME.ac}}</style></head><body>
<h1>系列总览（${total} 篇 / ${SERIES.length} 册）</h1><table><tr><th>#</th><th>册</th><th>篇数</th></tr>
${SERIES.map((g, i) => `<tr><td>${String(i + 1).padStart(2, '0')}</td><td>${esc(g.name)}</td><td>${g.articles.filter((a) => existsSync(join(BODY, a.id + '.json'))).length}</td></tr>`).join('')}
<tr class="total"><td></td><td>合计</td><td>${total}</td></tr></table></body></html>`
  writeFileSync(join(HTML_DIR, '00-index.html'), idx, 'utf8')
  await renderPdf(join(HTML_DIR, '00-index.html'), join(PDF_DIR, '00-系列总览.pdf'))
  console.log('done ->', PDF_DIR)
}
main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })