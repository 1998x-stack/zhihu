// lib/pdf.mjs — 系列 PDF 渲染（封面 → 可点目录 → 正文），图片真实嵌入
// 四条硬规则（每条都有实测依据）：
//   ① 真 <img>（绝不占位）  ② 知乎图走 _720w 且正则放行 ?query
//   ③ 同图双份去重（basename 归一；71 篇中 51 篇中招，354→196）
//   ④ 打印前先删目标文件（否则 existsSync 把旧 PDF 当成功）＋ 真实 Chrome UA（否则 CDN 567/挂死）
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { imgKey, imgSrc, zh2md } from './md.mjs'

export const THEMES = {
  blue: { ac: '#1f6fb4', ac2: '#2b7cbb', dark: '#16314c', quote: '#eaf3fb', quoteBd: '#9fc3e0', code: '#f4f6f8' },
  red: { ac: '#9c3b2f', ac2: '#8c2f1f', dark: '#5b1a12', quote: '#faf3e6', quoteBd: '#d8a86a', code: '#f4f1ea' },
  brown: { ac: '#8a5a2b', ac2: '#6f4620', dark: '#3f2a17', quote: '#f7f0e4', quoteBd: '#dcc39a', code: '#f5f1e8' },
}
// Chrome 路径可覆盖：公开仓库会被 Linux/CI 拿去跑，硬编码 macOS 路径会让 build 直接 ENOENT
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const fmtDate = (ts) => ts ? new Date(Number(ts) * (Number(ts) > 1e12 ? 1 : 1000)).toLocaleDateString('zh-CN') : ''

/**
 * images 模式：
 *   'embed' — 真 <img> 内嵌（默认，历史行为）
 *   'links' — 不出图，只出「图注 + 原图链接」（纯文字体例：体积可控、打印不依赖网络与登录态）
 */
function mdToHtml(md, opts = {}) {
  const NOLINK = opts.images === 'links'
  let imgNo = 0
  let out = ''; const lines = String(md || '').split('\n'); let i = 0; let lastImg = ''
  const inline = (s) => {
    let x = esc(s)
    x = x.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (m, alt, u) => {
      // 公式图（/equation?tex=…）：打印用的 Chrome 是独立 profile、无登录态，实测直取返回 403，
      // 所以绝不能当图片引用；把公式以 LaTeX 文本形式保留，既离线可打印又不丢内容
      const eq = String(u).match(/zhihu\.com\/equation\?(?:.*?&)?tex=([^&]+)/)
      if (eq) {
        let tex = eq[1]
        try { tex = decodeURIComponent(tex) } catch {}
        return `<code class="eq">${esc(tex)}</code>`
      }
      const k = imgKey(u)
      if (k && k === lastImg) return ''
      lastImg = k
      if (NOLINK) {
        // 链接模式：不降档（_720w 是缩略变体，读者要的是原图地址），只给编号 + 可点链接
        imgNo++
        const cap = (alt && !/^(图片|图|image|img|photo)$/i.test(alt)) ? '：' + esc(alt) : ''
        return `<span class="imgref"><b>图 ${imgNo}</b>${cap} <a href="${esc(u)}">${esc(u)}</a></span>`
      }
      return `<img class="artimg" src="${imgSrc(u)}" alt="${alt || '图'}"/>`
    })
    x = x.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    x = x.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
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

function css(t) {
  return `@page{size:A4;margin:20mm 17mm 19mm 17mm} html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:"PingFang SC","Hiragino Sans GB","Songti SC",sans-serif;color:#2a2420;background:#fffdf9;line-height:1.86;font-size:10.8pt;margin:0}
.cover{text-align:center;padding:30mm 8mm 0;break-after:page}.cover .eyebrow{font-size:10pt;letter-spacing:5px;color:${t.ac};margin-bottom:9mm}
.cover h1{font-family:"Songti SC",serif;font-size:33pt;color:${t.dark};margin:4mm 0 2mm}.cover .rule{width:44mm;height:2px;background:${t.ac};margin:9mm auto}
.cover .sub{font-size:12.5pt;color:#4b4136}.cover .sub b{color:${t.ac};font-size:15.5pt}.cover .meta{margin-top:22mm;color:#8a8178;font-size:9.5pt;line-height:2.1}
.toc h2{font-family:"Songti SC",serif;font-size:20pt;color:${t.dark};border-bottom:2px solid ${t.quoteBd};padding-bottom:5mm;margin:0 0 6mm}
.toc .row{display:flex;align-items:baseline;padding:2mm 0;border-bottom:1px dotted #cfd9e4;color:#333;text-decoration:none}
.toc .tnum{width:12mm;color:${t.ac};font-weight:700;font-size:10pt}.toc .ttitle{flex:1;font-size:10.8pt}.toc .tmeta{color:#9a9089;font-size:8.6pt;margin-left:3mm;white-space:nowrap;flex:none}
.article{break-before:page}.article .mhead{border-bottom:2px solid ${t.ac};padding-bottom:5.5mm;margin-bottom:8mm}
.article .chip{display:inline-block;background:${t.ac};color:#fff;border-radius:999px;min-width:12mm;text-align:center;padding:1.4mm 0;font-size:10pt;font-weight:700}
.article h1.title{font-family:"Songti SC",serif;font-size:18.5pt;line-height:1.5;color:${t.dark};margin:4.5mm 0 3mm}
.article .meta{color:#93897c;font-size:9pt}.article .meta b{color:#4e443a;font-weight:600}
.article p{text-indent:2em;margin:0 0 3.4mm;text-align:justify;orphans:3;widows:3}
.article .artimg{max-width:100%;height:auto;display:block;margin:4mm auto;break-inside:avoid}
.article .imgref{display:block;margin:2mm 0;padding:1.2mm 2mm;border-left:2px solid ${t.quoteBd};background:${t.code};font-size:8.4pt;line-height:1.5;word-break:break-all;color:#6b6259}
.article .imgref b{color:${t.ac};margin-right:1.5mm}.article .imgref a{color:#7a5c3a;text-decoration:none}
.article .eq{font-family:ui-monospace,Menlo,monospace;font-size:.92em;background:#f5f6f8;padding:1px 4px;border-radius:3px;word-break:break-word}
.article h2{font-family:"Songti SC",serif;font-size:14.5pt;color:${t.ac};border-left:4px solid ${t.ac};padding-left:3.5mm;margin:10mm 0 4mm;break-after:avoid}
.article h3{font-size:12.5pt;margin:7mm 0 3mm;break-after:avoid}
.article blockquote{border-left:4px solid ${t.quoteBd};background:${t.quote};color:#5a4634;margin:4mm 0;padding:3mm 3.5mm}
.article pre{background:${t.code};border:1px solid #e3dfd4;border-radius:3px;padding:4mm;font-size:8.6pt;line-height:1.5;white-space:pre-wrap;word-break:break-all;margin:4mm 0;break-inside:avoid}
.article code{background:${t.code};color:#8b3a1e;padding:0 1.5mm;border-radius:2px;font-size:9.2pt}
.article a{color:${t.ac};text-decoration:none}.article ul,.article ol{margin:3mm 0;padding-left:7mm}.article li{margin:1.2mm 0}
.article .src{margin-top:11mm;padding-top:4mm;border-top:1px solid #ddd6c9;color:#93897c;font-size:8.8pt;line-height:2}
table{width:100%;border-collapse:collapse;margin-top:8mm;font-size:10.5pt}th{background:${t.ac};color:#fff;padding:2.6mm 3mm;text-align:left}
td{border-bottom:1px solid #dce4ec;padding:2.4mm 3mm}tr.total td{font-weight:700;border-top:2px solid ${t.ac}}`
}

/** PDF 完整性：只有 %PDF 头 + %%EOF 尾齐备才算印成功（旧逻辑只看体积 >1000B，半截文件会被当成成品） */
export function pdfLooksComplete(target) {
  try {
    const size = statSync(target).size
    if (size < 1000) return false
    const buf = readFileSync(target)
    const head = buf.subarray(0, 5).toString('latin1')
    const tail = buf.subarray(Math.max(0, size - 2048)).toString('latin1')
    return head === '%PDF-' && tail.includes('%%EOF')
  } catch { return false }
}

export function renderPdf(htmlPath, pdfPath, { profile = '/tmp/zh-pdf-profile-' + process.pid, timeoutMs = 5400000 } = {}) {
  return new Promise((resolve, reject) => {
    try { rmSync(pdfPath, { force: true }) } catch {}
    const p = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', `--user-agent=${UA}`, `--user-data-dir=${profile}`,
      '--no-pdf-header-footer', '--virtual-time-budget=45000', '--print-to-pdf=' + pdfPath, 'file://' + htmlPath], { stdio: 'ignore' })
    // 没有 error 监听时，ENOENT 会变成未捕获异常直接掀翻整个 build，而不会进 skipped 列表
    p.on('error', (e) => reject(new Error('无法启动 Chrome（' + CHROME + '）: ' + e.message + ' → 可用 CHROME=<路径> 覆盖')))
    const t0 = Date.now()
    const int = setInterval(() => {
      try { if (pdfLooksComplete(pdfPath)) { clearInterval(int); p.kill('SIGKILL'); return resolve() } } catch {}
      if (Date.now() - t0 > timeoutMs) { clearInterval(int); p.kill('SIGKILL'); reject(new Error('render timeout: ' + pdfPath)) }
    }, 400)
  })
}

/** 生成全部册 + 总览；返回 {built:[{name,file,pages?}], skipped:[]} */
export async function buildSeries({ root, series, theme = 'blue', eyebrow = '文 章 合 集', fullCoverTitle, images = 'embed', onProgress }) {
  const t = THEMES[theme] || THEMES.blue
  const BODY = join(root, 'tmp_body'), PDF = join(root, 'pdf'), HTML = join(PDF, 'html')
  mkdirSync(HTML, { recursive: true })
  const built = [], skipped = []
  let total = 0
  const seenIds = new Set()
  for (let gi = 0; gi < series.length; gi++) {
    const g = series[gi]
    const arts = g.articles.filter((a) => existsSync(join(BODY, a.id + '.json')))
    if (!arts.length) { skipped.push(g.name); continue }
    for (const a of arts) seenIds.add(String(a.id))
    // 同名标题必须可区分：实测全书 386 个标题重复、覆盖 3004 篇，最大 21 个回答同题
    const normT = (t) => String(t).replace(/\s+/g, '').slice(0, 60)
    const tGroups = new Map()
    arts.forEach((a, i) => { const k = normT(a.title); if (!tGroups.has(k)) tGroups.set(k, []); tGroups.get(k).push(i) })
    const dupOf = (i) => { const g = tGroups.get(normT(arts[i].title)) || []; return g.length > 1 ? '（' + (g.indexOf(i) + 1) + '/' + g.length + '）' : '' }
    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><style>${css(t)}</style></head><body>
<div class="cover"><div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(g.name)}</h1><div class="rule"></div>
<div class="sub">共 <b>${arts.length}</b> 篇</div>
<div class="meta">生成日期：${new Date().toLocaleDateString('zh-CN')}<br/>仅供个人学习与研究整理 · 版权归原作者</div></div>
<div class="toc"><h2>本册目录</h2>${arts.map((a, i) => `<a class="row" href="#a-${i}"><span class="tnum">${String(i + 1).padStart(2, '0')}</span><span class="ttitle">${esc(a.title)}${dupOf(i)}</span><span class="tmeta">${(a.author ? esc(a.author) + ' · ' : '') + (a.voteup ? '👍 ' + Number(a.voteup).toLocaleString('en-US') : '')}</span></a>`).join('')}</div>
${arts.map((a, i) => {
      let md = ''; try { md = JSON.parse(readFileSync(join(BODY, a.id + '.json'), 'utf8')).md || '' } catch { md = '（正文缺失）' }
      const bits = []
      if (a.voteup) bits.push(`👍 <b>${Number(a.voteup).toLocaleString('en-US')}</b> 赞同`)
      if (a.author) bits.push(esc(a.author))
      if (a.created) bits.push(`发布 <b>${fmtDate(a.created)}</b>`)
      // 高赞却极短 = 采集时正文没抓全（实测 192 篇，最极端 13 字 / 76,512 赞）：不删，但让读者看见
      const plain = String(md).replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/^#.*$/gm, ' ').replace(/^>.*$/gm, ' ').replace(/\s+/g, '').length
      if ((plain < 200 && Number(a.voteup) >= 1000) || plain < 40) bits.push('⚠ 正文疑为截断')
      return `<div class="article" id="a-${i}"><div class="mhead"><span class="chip">第 ${i + 1} 篇</span><h1 class="title">${esc(a.title)}</h1><div class="meta">${bits.join('　·　')}</div></div>${mdToHtml(md, { images })}${a.url ? `<div class="src">原文：<a href="${esc(a.url)}">${esc(a.url)}</a></div>` : ''}</div>`
    }).join('\n')}</body></html>`
    const num = g.__gi || gi + 1   // --only 单卷重印时保留原始卷号，避免覆盖别册的 html
    const hf = join(HTML, `series-${String(num).padStart(2, '0')}.html`)
    writeFileSync(hf, html, 'utf8')
    const fn = `${String(num).padStart(2, '0')}-${g.name.replace(/[\\/:*?"<>|]/g, '-')}.pdf`
    try { await renderPdf(hf, join(PDF, fn)); built.push({ name: g.name, file: fn }); if (onProgress) onProgress(fn) }
    catch (e) { skipped.push(g.name + '(' + e.message + ')') }
  }
  total = seenIds.size
  const idx = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"/><style>@page{size:A4;margin:18mm}body{font-family:"PingFang SC","Songti SC",serif;line-height:1.9;background:#fffdf9}h1{font-size:24pt;color:${t.dark};border-bottom:3px solid ${t.ac};padding-bottom:6mm}${css(t).split('\n').filter(l=>l.startsWith('table')||l.startsWith('th')||l.startsWith('td')||l.startsWith('tr')).join('\n')}</style></head><body>
<h1>${esc(fullCoverTitle || '系列总览')}（${total} 篇 / ${series.length} 册）</h1><table><tr><th>#</th><th>册</th><th>篇数</th></tr>
${series.map((g, i) => `<tr><td>${String(i + 1).padStart(2, '0')}</td><td>${esc(g.name)}</td><td>${g.articles.filter((a) => existsSync(join(BODY, a.id + '.json'))).length}</td></tr>`).join('')}
<tr class="total"><td></td><td>合计</td><td>${total}</td></tr></table></body></html>`
  writeFileSync(join(HTML, '00-index.html'), idx, 'utf8')
  await renderPdf(join(HTML, '00-index.html'), join(PDF, '00-系列总览.pdf'))
  built.push({ name: '系列总览', file: '00-系列总览.pdf' })
  return { built, skipped, total }
}

export { mdToHtml }