#!/usr/bin/env node
/**
 * wx_pdf.mjs — 将微信抓取的 5 个专辑(md)按序合并为 PDF(与 build_pdf 同套出版社式排版)。
 * 顺序：按 wx_body/<hid>/<NNN>_*.md 的文件序(即专辑列表顺序)。
 * 输出：pdf/<NN>-<系列>.pdf + pdf/00-总览.pdf
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const ROOT = '/Users/x/Desktop/projects/weixin-gonghangx'
const BODY = join(ROOT, 'wx_body')
const PDF_DIR = join(ROOT, 'pdf')
const HTML_DIR = join(PDF_DIR, 'html')
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const CHROME_PROFILE = '/tmp/wx-cpdf-blank'

mkdirSync(PDF_DIR, { recursive: true })
mkdirSync(HTML_DIR, { recursive: true })

const SERIES = [
  { hid: '6',  name: '毛泽东传' },
  { hid: '8',  name: '苏区的斗争' },
  { hid: '10', name: '长征' },
  { hid: '11', name: '延安' },
  { hid: '12', name: '解放战争' },
]

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }

function mdToHtml(md) {
  // mini md -> html (适配 wxHtml2md 产物)
  let out = ''
  const lines = String(md || '').split('\n')
  let i = 0
  const inline = (s) => {
    let x = esc(s)
    // image: ![图](url) 或 [![图](url)] —— 输出真 <img>(mmbiz.qpic.cn 公开可达);去掉 URL 尾部的 #imgIndex= 片段
    x = x.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s#]+)(?:#[^)]*)?\)/g, (m, alt, u) => `<img class="artimg" src="${u}" alt="${alt || '图'}"/>`)
    x = x.replace(/\[!\[图\]\((https?:\/\/[^)\s#]+)(?:#[^)]*)?\)\]/g, (m, u) => `<img class="artimg" src="${u}" alt="图"/>`)
    x = x.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    x = x.replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    x = x.replace(/`([^`]+)`/g, '<code>$1</code>')
    x = x.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    return x
  }
  while (i < lines.length) {
    const L = lines[i]
    if (/^\s*```/.test(L)) { const buf=[]; i++; while(i<lines.length && !/^\s*```/.test(lines[i])) {buf.push(lines[i]);i++} i++; out+='<pre>'+esc(buf.join('\n'))+'</pre>' }
    else if (/^\s*#{1,6}\s/.test(L)) { const m=L.match(/^\s*(#{1,6})\s*(.*)$/); const lvl=m[1].length; out+=`<h${lvl}>${inline(m[2])}</h${lvl}>`; i++ }
    else if (/^\s*---+$/.test(L)) { out+='<hr/>'; i++ }
    else if (/^\s*>\s?/.test(L)) { const buf=[]; while(i<lines.length && /^\s*>\s?/.test(lines[i])){buf.push(lines[i].replace(/^\s*>\s?/,''));i++} out+='<blockquote>'+buf.map(inline).join('<br/>')+'</blockquote>' }
    else if (/^\s*[-*+]\s+/.test(L)) { const buf=[]; while(i<lines.length && /^\s*[-*+]\s+/.test(lines[i])){buf.push(lines[i].replace(/^\s*[-*+]\s+/,''));i++} out+='<ul>'+buf.map(x=>'<li>'+inline(x)+'</li>').join('')+'</ul>' }
    else if (/^\s*\d+[.、]\s+/.test(L)) { const buf=[]; while(i<lines.length && /^\s*\d+[.、]\s+/.test(lines[i])){buf.push(lines[i].replace(/^\s*\d+[.、]\s+/,''));i++} out+='<ol>'+buf.map(x=>'<li>'+inline(x)+'</li>').join('')+'</ol>' }
    else if (L.trim()==='') { i++ }
    else { const buf=[]; while(i<lines.length && lines[i].trim()!=='' && !/^\s*#{1,6}\s/.test(lines[i]) && !/^\s*```/.test(lines[i])){buf.push(lines[i].trim());i++} out+='<p>'+buf.map(inline).join('<br/>')+'</p>' }
  }
  return out
}

function parseFile(path) {
  const raw = readFileSync(path, 'utf8')
  let title = '', author = '', publish = '', url = '', body = raw
  const m = raw.match(/^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/)
  if (m) {
    body = m[2]
    const f = m[1]
    const g = (k) => { const mm = f.match(new RegExp('^' + k + ':\\s*(.*)$', 'm')); return mm ? mm[1].trim() : '' }
    title = g('title'); author = g('author'); publish = g('publish'); url = g('url')
  }
  if (!title) title = path.split('/').pop()
  return { title, author, publish, url, body }
}

const CSS = `
@page { size: A4; margin: 20mm 17mm 19mm 17mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family:"PingFang SC","Hiragino Sans GB","Songti SC",sans-serif; color:#2b2620; background:#fffdf9; line-height:1.86; font-size:10.8pt; margin:0; }
.cover { text-align:center; padding:26mm 8mm 0; break-after:page; }
.cover .eyebrow { font-size:10pt; letter-spacing:6px; color:#9c3b2f; margin-bottom:8mm; }
.cover h1 { font-family:"Songti SC","STSong",serif; font-size:34pt; letter-spacing:3px; color:#2b2018; margin:4mm 0 2mm; }
.cover .rule { width:44mm; height:2px; background:#9c3b2f; margin:9mm auto; }
.cover .sub { font-size:12.5pt; color:#5b4f43; margin-top:2mm; }
.cover .sub b { color:#9c3b2f; font-size:15.5pt; }
.cover .chips { margin-top:15mm; }
.cover .chip { display:inline-block; border:1px solid #d8c5a8; border-radius:999px; padding:2.2mm 6mm; margin:0 2mm; font-size:9.5pt; color:#5b4f43; background:#faf3e6; }
.cover .meta { margin-top:22mm; color:#8a8178; font-size:9.5pt; line-height:2.1; }
.cover .foot { margin-top:14mm; color:#a89e92; font-size:9.5pt; }
.toc { padding-top:4mm; }
.toc h2 { font-family:"Songti SC",serif; font-size:20pt; color:#2b2018; border-bottom:2px solid #c9a27a; padding-bottom:5mm; margin:0 0 6mm; letter-spacing:2px; }
.toc .row { display:flex; align-items:baseline; padding:2mm 0; border-bottom:1px dotted #d8cbb8; color:#3a342c; text-decoration:none; }
.toc .tnum { width:12mm; color:#9c3b2f; font-weight:700; font-size:10pt; }
.toc .ttitle { flex:1; font-size:10.8pt; }
.article { break-before:page; }
.article .mhead { border-bottom:2px solid #c9a27a; padding-bottom:5.5mm; margin-bottom:8mm; }
.article .chip { display:inline-block; background:#9c3b2f; color:#fffdf9; border-radius:999px; min-width:12mm; text-align:center; padding:1.4mm 0; font-size:10pt; font-weight:700; }
.article h1.title { font-family:"Songti SC","STSong",serif; font-size:19pt; line-height:1.5; color:#2b2018; margin:4.5mm 0 3mm; letter-spacing:.5px; }
.article .meta { color:#93897c; font-size:9pt; letter-spacing:.4px; }
.article .meta b { color:#4e443a; font-weight:600; }
.article p { text-indent:2em; margin:0 0 3.4mm 0; text-align:justify; orphans:3; widows:3; }
.article .artimg { max-width:100%; height:auto; display:block; margin:4mm auto; break-inside:avoid; }
.article .notepic { color:#9a908a; font-size:9pt; }
.article h2 { font-family:"Songti SC",serif; font-size:14.5pt; color:#7c2318; border-left:4px solid #9c3b2f; padding-left:3.5mm; margin:10mm 0 4mm; break-after:avoid; line-height:1.5; }
.article h3 { font-size:12.5pt; margin:7mm 0 3mm; break-after:avoid; }
.article blockquote { border-left:4px solid #d8a86a; background:#faf3e6; color:#5a4634; margin:4mm 0; padding:3mm 3.5mm; }
.article pre { background:#f4f1ea; border:1px solid #e6ddca; border-radius:3px; padding:4mm; font-size:9pt; line-height:1.55; white-space:pre-wrap; word-break:break-all; margin:4mm 0; }
.article code { background:#f4f1ea; color:#8b3a1e; padding:0 1.5mm; border-radius:2px; font-size:9.3pt; }
.article a { color:#9c3b2f; text-decoration:none; }
.article ul, .article ol { margin:3mm 0; padding-left:7mm; }
.article li { margin:1.2mm 0; }
.article hr { border:0; border-top:1px dotted #c9bfab; margin:6mm 0; }
.article .src { margin-top:11mm; padding-top:4mm; border-top:1px solid #ddd2bf; color:#93897c; font-size:8.8pt; line-height:2; }
`

function coverHtml(name, count) {
  return `<div class="cover">
  <div class="eyebrow">微 信 公 众 号 · 同 名 系 列 作 品</div>
  <h1>${esc(name)}</h1>
  <div class="rule"></div>
  <div class="sub">共 <b>${count}</b> 篇完整推文 · 按专辑顺序合集</div>
  <div class="chips"><span class="chip">公众号 · 躬行客</span><span class="chip">A4 · 目录可点击跳转</span></div>
  <div class="meta">收录日期：${new Date().toLocaleDateString('zh-CN')}<br/>本文档仅供个人学习与研究整理 · 版权归原作者</div>
  <div class="foot">目录见下页 · 点击目录条目可跳转对应推文</div>
</div>`
}

function tocHtml(arts) {
  const rows = arts.map((a, i) => `<a class="row" href="#a-${i}"><span class="tnum">${String(i + 1).padStart(2, '0')}</span><span class="ttitle">${esc(a.title)}</span></a>`).join('\n')
  return `<div class="toc"><h2>本册目录</h2>${rows}</div>`
}

function artHtml(a, i) {
  const metaBits = []
  if (a.publish) metaBits.push(`发布于 <b>${esc(a.publish)}</b>`)
  if (a.author) metaBits.push(`作者 ${esc(a.author)}`)
  metaBits.push('公众号 躬行客')
  const src = a.url ? `<div class="src">原文链接：<a href="${esc(a.url)}">${esc(a.url)}</a></div>` : ''
  return `
<div class="article" id="a-${i}">
  <div class="mhead">
    <span class="chip">第 ${i + 1} 篇</span>
    <h1 class="title">${esc(a.title)}</h1>
    <div class="meta">${metaBits.join('　·　')}</div>
  </div>
  ${mdToHtml(a.body)}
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
      '--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      `--user-data-dir=${CHROME_PROFILE}`,
      '--no-pdf-header-footer', '--virtual-time-budget=45000', '--print-to-pdf=' + pdf,
      'file://' + html,
    ], { stdio: 'ignore' })
    const t0 = Date.now()
    let did = false
    const int = setInterval(() => {
      try { if (existsSync(pdf) && statSync(pdf).size > 1000) { clearInterval(int); if (!did) { did = true; p.kill('SIGKILL') } resolve(); return } } catch {}
      if (Date.now() - t0 > 240000) { clearInterval(int); if (!did) { did = true; p.kill('SIGKILL') } reject(new Error('timeout ' + pdf)) }
    }, 400)
  })
}

async function buildAll() {
  const built = []
  for (const ss of SERIES) {
    const dir = join(BODY, ss.hid)
    const files = (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.md')) : []).sort()
    const arts = files.map((f) => parseFile(join(dir, f)))
    if (!arts.length) { console.log('skip', ss.hid, 'no files'); continue }
    const inner = coverHtml(ss.name, arts.length) + tocHtml(arts) + arts.map((a, i) => artHtml(a, i)).join('\n')
    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><style>${CSS}</style></head><body>${inner}</body></html>`
    const htmlFile = join(HTML_DIR, `album-${ss.hid}.html`)
    writeFileSync(htmlFile, html, 'utf8')
    const fname = `album-${ss.hid}-${ss.name}.pdf`
    await renderPdf(htmlFile, join(PDF_DIR, fname))
    built.push({ name: ss.name, count: arts.length, file: fname })
    console.log('PDF ->', fname)
  }
  const total = built.reduce((s, b) => s + b.count, 0)
  const idxHtml = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/>
<style>@page{size:A4;margin:18mm}body{font-family:"PingFang SC",serif;color:#2d2620;line-height:1.9;background:#fffdf9}
h1{font-family:"Songti SC",serif;font-size:24pt;border-bottom:3px solid #c9a27a;padding-bottom:6mm}
.meta{color:#8a8174;font-size:10pt;margin-top:4mm}table{width:100%;border-collapse:collapse;margin-top:8mm;font-size:10.5pt}
th{background:#9c3b2f;color:#fff;padding:2.6mm 3mm;text-align:left}td{border-bottom:1px solid #e0d5c0;padding:2.4mm 3mm}
tr.total td{font-weight:700;border-top:2px solid #9c3b2f}.note{color:#a89e92;font-size:9pt;margin-top:10mm}
</style></head><body>
<h1>「躬行客」公众号 系列合集 · PDF 总览</h1>
<div class="meta">公众号：躬行客 · 共 ${total} 篇 · ${built.length} 个专辑 · 独立 Markdown 也已入库（wx_body/）</div>
<table><tr><th>#</th><th>专辑</th><th>篇数</th><th>文件</th></tr>
${built.map((b, i) => `<tr><td>${i + 1}</td><td>${esc(b.name)}</td><td>${b.count}</td><td>${esc(b.file)}</td></tr>`).join('')}
<tr class="total"><td></td><td>合计</td><td>${total}</td><td></td></tr></table>
<p class="note">排版：封面 → 本册目录（可点击跳转）→ 各篇正文；正文首行缩进、两端对齐、章节色标。版权归原作者。</p>
</body></html>`
  const idxFile = join(HTML_DIR, '00-index.html')
  writeFileSync(idxFile, idxHtml, 'utf8')
  await renderPdf(idxFile, join(PDF_DIR, '00-总览.pdf'))
  console.log('  -> 00-总览.pdf')
}

buildAll().then(() => console.log('done')).catch((e) => { console.error('FATAL', e.message); process.exit(1) })