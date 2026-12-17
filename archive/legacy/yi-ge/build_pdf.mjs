#!/usr/bin/env node
/**
 * build_pdf.mjs — build one complete (publication-quality) PDF per 主题/合集 series.
 * 排版升级（参照前端/印刷设计原则）：
 *   - 封面有饰线标题 + 收编信息 chips + 提示
 *   - 「本册目录」页：每条目可点选，在 PDF 内直接跳转对应文章
 *   - 每篇文章：编号章 + 衬线大标题 + 元信息行（发布/字数/评论）+ 正文
 *   - 正文：中文首行缩进 2em、两端对齐、节制留白；h2 红色色标；引用块 & 代码块独立样式
 *   - 打印调色 exact，widows/orphans 控制，避免标题悬空分页
 * Usage: node build_pdf.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const ROOT = '/Users/x/Desktop/projects/yi-ge-sha-zi-38-98'
const BODY = join(ROOT, 'tmp_body')
const PDF_DIR = join(ROOT, 'pdf')
const HTML_DIR = join(PDF_DIR, 'html')
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const CHROME_PROFILE = '/tmp/cpdf-blank'

mkdirSync(PDF_DIR, { recursive: true })
mkdirSync(HTML_DIR, { recursive: true })

const groups = JSON.parse(readFileSync(join(ROOT, 'links/series.json'), 'utf8'))
  .filter((g) => g.articles.length > 0 && g.name !== '综合与其它')

function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }

function inline(s) {
  s = esc(s)
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>')
  s = s.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, '<span class="notepic">[图片：$1]</span>')
  s = s.replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
  return s
}

function md2html(md) {
  const lines = String(md || '').split('\n')
  const out = []
  let i = 0
  while (i < lines.length) {
    const L = lines[i]
    if (/^\s*```/.test(L)) {
      const buf = []
      i++
      while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(lines[i]); i++ }
      i++
      out.push('<pre>' + esc(buf.join('\n')) + '</pre>')
    } else if (/^\s*#{1,6}\s/.test(L)) {
      const m = L.match(/^\s*(#{1,6})\s*(.*)$/)
      const lvl = m[1].length
      out.push(`<h${lvl}>${inline(m[2])}</h${lvl}>`)
      i++
    } else if (/^\s*---+$/.test(L)) {
      out.push('<hr/>'); i++
    } else if (/^\s*>/.test(L)) {
      const buf = []
      while (i < lines.length && /^\s*>/.test(lines[i])) { buf.push(lines[i].replace(/^\s*> ?/, '')); i++ }
      out.push('<blockquote>' + buf.map(inline).join('<br/>') + '</blockquote>')
    } else if (/^\s*[-*+]\s+/.test(L)) {
      const buf = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) { buf.push(lines[i].replace(/^\s*[-*+]\s+/, '')); i++ }
      out.push('<ul>' + buf.map((x) => '<li>' + inline(x) + '</li>').join('') + '</ul>')
    } else if (/^\s*\d+[.、]\s+/.test(L)) {
      const buf = []
      while (i < lines.length && /^\s*\d+[.、]\s+/.test(lines[i])) { buf.push(lines[i].replace(/^\s*\d+[.、]\s+/, '')); i++ }
      out.push('<ol>' + buf.map((x) => '<li>' + inline(x) + '</li>').join('') + '</ol>')
    } else if (L.trim() === '') {
      i++
    } else {
      const buf = []
      while (i < lines.length && lines[i].trim() !== '' && !/^\s*#{1,6}\s/.test(lines[i]) && !/^\s*```/.test(lines[i])) { buf.push(lines[i].trim()); i++ }
      out.push('<p>' + buf.map(inline).join('<br/>') + '</p>')
    }
  }
  return out.join('\n')
}

const CSS = `
@page { size: A4; margin: 20mm 17mm 19mm 17mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family:"PingFang SC","Hiragino Sans GB","Songti SC","Noto Sans CJK SC",sans-serif; color:#2b2620; background:#fffdf9; line-height:1.86; font-size:10.8pt; margin:0; }

/* ---------- cover ---------- */
.cover { text-align:center; padding: 26mm 8mm 0; break-after: page; }
.cover .eyebrow { font-size:10pt; letter-spacing:6px; color:#9c3b2f; margin-bottom:8mm; }
.cover h1 { font-family:"Songti SC","STSong",serif; font-size:34pt; letter-spacing:3px; color:#2b2018; margin:4mm 0 2mm; }
.cover .rule { width:44mm; height:2px; background:#9c3b2f; margin:9mm auto; }
.cover .sub { font-size:12.5pt; color:#5b4f43; margin-top:2mm; }
.cover .sub b { color:#9c3b2f; font-size:15.5pt; }
.cover .chips { margin-top:15mm; }
.cover .chip { display:inline-block; border:1px solid #d8c5a8; border-radius:999px; padding:2.2mm 6mm; margin:0 2mm; font-size:9.5pt; color:#5b4f43; background:#faf3e6; }
.cover .meta { margin-top:22mm; color:#8a8178; font-size:9.5pt; line-height:2.1; }
.cover .foot { margin-top:14mm; color:#a89e92; font-size:9.5pt; letter-spacing:1px; }

/* ---------- toc ---------- */
.toc { padding-top:4mm; }
.toc h2 { font-family:"Songti SC",serif; font-size:20pt; color:#2b2018; border-bottom:2px solid #c9a27a; padding-bottom:5mm; margin:0 0 6mm; letter-spacing:2px; }
.toc .row { display:flex; align-items:baseline; padding:2mm 0; border-bottom:1px dotted #d8cbb8; color:#3a342c; text-decoration:none; }
.toc .tnum { width:12mm; color:#9c3b2f; font-weight:700; font-size:10pt; }
.toc .ttitle { flex:1; font-size:10.8pt; }

/* ---------- article ---------- */
.article { break-before: page; }
.article .mhead { border-bottom:2px solid #c9a27a; padding-bottom:5.5mm; margin-bottom:8mm; }
.article .chip { display:inline-block; background:#9c3b2f; color:#fffdf9; border-radius:999px; min-width:12mm; text-align:center; padding:1.4mm 0; font-size:10pt; font-weight:700; }
.article h1.title { font-family:"Songti SC","STSong",serif; font-size:19pt; line-height:1.5; color:#2b2018; margin:4.5mm 0 3mm; letter-spacing:.5px; }
.article .meta { color:#93897c; font-size:9pt; letter-spacing:.4px; }
.article .meta b { color:#4e443a; font-weight:600; }
.article p { text-indent:2em; margin:0 0 3.4mm 0; text-align:justify; orphans:3; widows:3; }
.article .notepic { color:#9a908a; font-size:9pt; text-indent:0; }
.article h2 { font-family:"Songti SC",serif; font-size:14.5pt; color:#7c2318; border-left:4px solid #9c3b2f; padding-left:3.5mm; margin:10mm 0 4mm; line-height:1.5; break-after:avoid; }
.article h3 { font-size:12.5pt; color:#3b342c; margin:7mm 0 3mm; break-after:avoid; }
.article h4 { font-size:11.5pt; margin:5mm 0 2.5mm; break-after:avoid; }
.article blockquote { border-left:4px solid #d8a86a; background:#faf3e6; color:#5a4634; margin:4mm 0; padding:3mm 3.5mm; }
.article pre { background:#f4f1ea; border:1px solid #e6ddca; border-radius:3px; padding:4mm; font-size:9pt; line-height:1.55; white-space:pre-wrap; word-break:break-all; break-inside:avoid; margin:4mm 0; }
.article code { background:#f4f1ea; color:#8b3a1e; padding:0 1.5mm; border-radius:2px; font-size:9.3pt; }
.article a { color:#9c3b2f; text-decoration:none; }
.article ul, .article ol { margin:3mm 0; padding-left:7mm; }
.article li { margin:1.2mm 0; orphans:3; widows:3; }
.article hr { border:0; border-top:1px dotted #c9bfab; margin:6mm 0; }
.article .src { margin-top:11mm; padding-top:4mm; border-top:1px solid #ddd2bf; color:#93897c; font-size:8.8pt; line-height:2; }
.article .src a { color:#93897c; }
`

function fmtDate(ts) {
  if (!ts) return ''
  return new Date(Number(ts) * 1000).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
}
function wc(md) { const s = String(md || '').replace(/\s/g, ''); return s.length }

function htmlDoc(shellInner) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/>
<style>${CSS}</style></head><body>
${shellInner}
</body></html>`
}

function coverHtml(name, arts) {
  const title = esc(name.replace(/系列$/, ''))
  const numbered = arts.filter((a) => typeof a._n === 'number')
  const chips = [`<span class="chip">收编 ${arts.length} 篇</span>`]
  if (numbered.length >= arts.length * 0.5 && numbered.length) {
    chips.push(`<span class="chip">作者编号 ${numbered[0]._n} – ${numbered[numbered.length - 1]._n}</span>`)
  }
  chips.push('<span class="chip">A4 · 目录可点击跳转</span>')
  return `
<div class="cover">
  <div class="eyebrow">知 乎 · 躬 行 客 文 章 合 集</div>
  <h1>${title}</h1>
  <div class="rule"></div>
  <div class="sub">共 <b>${arts.length}</b> 篇完整文章 · 按篇目顺序合集</div>
  <div class="chips">${chips.join('')}</div>
  <div class="meta">
    作者：躬行客　·　归档日期：${new Date().toLocaleDateString('zh-CN')}<br/>
    原文：https://www.zhihu.com/people/yi-ge-sha-zi-38-98/posts<br/>
    本文档仅供个人学习与研究整理 · 版权归原作者
  </div>
  <div class="foot">目录见下页 · 点击目录条目可跳转对应文章</div>
</div>`
}

function tocHtml(arts) {
  const rows = arts.map((a, i) =>
    `<a class="row" href="#a-${a.id}"><span class="tnum">${String(i + 1).padStart(2, '0')}</span><span class="ttitle">${esc(a.title || '')}</span></a>`
  ).join('\n')
  return `<div class="toc"><h2>本册目录</h2>${rows}</div>`
}

function articleHtml(it, idx) {
  const f = join(BODY, it.id + '.json')
  let md = '', comment = 0, url = ''
  try { const j = JSON.parse(readFileSync(f, 'utf8')); md = j.md || ''; comment = j.comment || 0; url = j.url || '' } catch {}
  const metaBits = []
  if (it.updated) metaBits.push(`发布 <b>${fmtDate(it.updated)}</b>`)
  const n = wc(md)
  if (n) metaBits.push(`约 <b>${n}</b> 字`)
  if (comment) metaBits.push(`评论 ${comment}`)
  metaBits.push('作者 躬行客')
  const src = url ? `<div class="src">原文链接：<a href="${esc(url)}">${esc(url)}</a></div>` : ''
  return `
<div class="article" id="a-${esc(it.id)}">
  <div class="mhead">
    <span class="chip">第 ${idx} 篇</span>
    <h1 class="title">${esc(it.title || '')}</h1>
    <div class="meta">${metaBits.join('　·　')}</div>
  </div>
  ${md2html(md)}
  ${src}
</div>`
}

function pad(n) { return String(n).padStart(2, '0') }

async function buildAll() {
  const built = []
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi]
    const arts = g.articles
    const inner = coverHtml(g.name, arts) + tocHtml(arts) + arts.map((a, i) => articleHtml({ ...a }, i + 1)).join('\n')
    const html = htmlDoc(inner)
    const safeName = g.name.replace(/[\\/:*?"<>|]/g, '-')
    const fname = `${pad(gi + 1)}-${safeName}.pdf`
    const htmlFile = join(HTML_DIR, `series-${pad(gi + 1)}.html`)
    writeFileSync(htmlFile, html, 'utf8')
    await renderPdf(htmlFile, join(PDF_DIR, fname))
    built.push({ name: g.name, count: arts.length, file: fname })
    console.log('PDF ->', fname)
  }
  // master index pdf
  const total = built.reduce((s, b) => s + b.count, 0)
  const idxHtml = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/>
<style>@page{size:A4;margin:18mm} body{font-family:"PingFang SC","Songti SC",serif;color:#2d2620;line-height:1.9;background:#fffdf9}
h1{font-family:"Songti SC",serif;font-size:24pt;color:#2b2018;letter-spacing:2px;border-bottom:3px solid #c9a27a;padding-bottom:6mm}
.meta{color:#8a8174;font-size:10pt;margin-top:4mm}
table{width:100%;border-collapse:collapse;margin-top:8mm;font-size:10.5pt}
th{background:#9c3b2f;color:#fffdf6;padding:2.6mm 3mm;text-align:left;font-weight:600}
td{border-bottom:1px solid #e0d5c0;padding:2.4mm 3mm}
tr.total td{font-weight:700;border-top:2px solid #9c3b2f}
a{color:#9c3b2f;text-decoration:none}
.note{color:#a89e92;font-size:9pt;margin-top:10mm}
</style></head><body>
<h1>「躬行客」文章合集 · 系列 PDF 总览</h1>
<div class="meta">作者：躬行客（知乎 /posts）· 共 ${total} 篇 · ${built.length} 个系列 · 逐系列合并为完整 PDF · A4</div>
<table>
<tr><th>#</th><th>系列</th><th>篇数</th><th>文件</th></tr>
${built.map((b, i) => `<tr><td>${i + 1}</td><td>${esc(b.name)}</td><td>${b.count}</td><td>${esc(b.file)}</td></tr>`).join('')}
<tr class="total"><td></td><td>合计</td><td>${total}</td><td></td></tr>
</table>
<p class="note">排版说明：每册含 封面 → 本册目录（可点选跳转）→ 各篇正文；正文采用中文首行缩进、两端对齐、章节色标、引用块与代码块独立样式。正文版权归原作者所有。</p>
</body></html>`
  const idxFile = join(HTML_DIR, '00-index.html')
  writeFileSync(idxFile, idxHtml, 'utf8')
  await renderPdf(idxFile, join(PDF_DIR, '00-总览.pdf'))
  console.log('  -> 00-总览.pdf')
}

function renderPdf(html, pdf) {
  return new Promise((resolve, reject) => {
    const p = spawn(CHROME, [
      '--headless=new', '--disable-gpu', '--no-sandbox',
      '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking',
      `--user-data-dir=${CHROME_PROFILE}`,
      '--no-pdf-header-footer',
      '--print-to-pdf=' + pdf,
      'file://' + html,
    ], { stdio: 'ignore' })
    const t0 = Date.now()
    let didKill = false
    const int = setInterval(() => {
      try {
        if (existsSync(pdf) && statSync(pdf).size > 1000) {
          clearInterval(int)
          if (!didKill) { didKill = true; p.kill('SIGKILL') }
          resolve()
        }
      } catch {}
      if (Date.now() - t0 > 60000) {
        clearInterval(int)
        if (!didKill) { didKill = true; p.kill('SIGKILL') }
        reject(new Error('pdf timeout: ' + pdf))
      }
    }, 400)
  })
}

buildAll().then(() => console.log('done')).catch((e) => { console.error('FATAL', e.message); process.exit(1) })