#!/usr/bin/env node
/**
 * build-site.mjs — 生成 GitHub Pages 站点（单文件、自包含、不依赖 CDN）。
 *
 * 站点不放大 PDF（363 MB 会撑爆 Pages 的 1 GB 限制），只放索引页 + 指向 raw 的下载链接，
 * 页面体积 < 100 KB。用法：node scripts/project/build-site.mjs → 写出 site/index.html
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = dirname(dirname(HERE))
const REPO_URL = process.env.REPO_URL || 'https://github.com/1998x-stack/zhihu'
const RAW = REPO_URL.replace('https://github.com/', 'https://raw.githubusercontent.com/') + '/main/'

const pageCount = (p) => {
  try {
    const b = readFileSync(p, 'latin1')
    const c = [...b.matchAll(/\/Count\s+(\d+)/g)].map((m) => Number(m[1]))
    return c.length ? Math.max(...c) : 0
  } catch { return 0 }
}

const series = JSON.parse(readFileSync(join(REPO, 'corpus/links/series.json'), 'utf8'))
const pdfs = readdirSync(join(REPO, 'pdf')).filter((f) => f.endsWith('.pdf')).sort()
const rows = pdfs.map((f) => {
  const full = join(REPO, 'pdf', f)
  const name = f.replace(/^\d+-/, '').replace(/\.pdf$/, '')
  const v = series.find((s) => s.name === name)
  return {
    file: f, no: f.slice(0, 2), name,
    count: v ? v.articles.length : 0,
    pages: pageCount(full),
    mb: (statSync(full).size / 1048576).toFixed(1),
    url: RAW + encodeURI('pdf/' + f),
  }
})
const total = rows.filter((r) => r.count).reduce((n, r) => n + r.count, 0)
const totalPages = rows.reduce((n, r) => n + r.pages, 0)
const totalMB = rows.reduce((n, r) => n + Number(r.mb), 0).toFixed(0)
const fmt = (n) => Number(n).toLocaleString("en-US")

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const trs = rows.map((r) => [
  '      <tr>',
  '        <td class="no">' + r.no + '</td>',
  '        <td class="name"><a href="' + r.url + '">' + esc(r.name) + '</a></td>',
  '        <td class="num">' + (r.count || "—") + '</td>',
  '        <td class="num">' + (r.pages || "—") + '</td>',
  '        <td class="num">' + r.mb + ' MB</td>',
  '        <td class="dl"><a href="' + r.url + '" download>PDF</a></td>',
  '      </tr>',
].join('\n')).join('\n')

const css = [
  ':root{--ink:#1f2328;--sub:#6b6560;--line:#e2ddd4;--paper:#fbf9f5;--accent:#8b3a1e;--blue:#2f5d8a}',
  '*{box-sizing:border-box}',
  'body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.75 -apple-system,"PingFang SC","Hiragino Sans GB",sans-serif}',
  '.wrap{max-width:960px;margin:0 auto;padding:56px 24px 80px}',
  'h1{font-family:"Songti SC",serif;font-size:34px;line-height:1.3;margin:0 0 12px}',
  'h1 .em{color:var(--accent)}',
  '.lede{color:var(--sub);margin:0 0 28px}',
  '.stats{display:flex;flex-wrap:wrap;gap:12px;margin:0 0 40px;padding:0;list-style:none}',
  '.stats li{flex:1 1 150px;border:1px solid var(--line);border-radius:10px;padding:14px 16px;background:#fff}',
  '.stats b{display:block;font-family:"Songti SC",serif;font-size:26px;line-height:1.2;color:var(--blue)}',
  '.stats span{color:var(--sub);font-size:13px}',
  'h2{font-family:"Songti SC",serif;font-size:21px;margin:44px 0 14px;padding-bottom:8px;border-bottom:1px solid var(--line)}',
  'table{width:100%;border-collapse:collapse;font-size:15px}',
  'th,td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line)}',
  'th{color:var(--sub);font-weight:600;font-size:13px}',
  'td.no{color:var(--sub);width:44px}',
  'td.num{text-align:right;color:var(--sub);width:92px;font-variant-numeric:tabular-nums}',
  'td.dl{width:64px;text-align:right}',
  'td.dl a{display:inline-block;padding:3px 10px;border:1px solid var(--accent);border-radius:999px;color:var(--accent);text-decoration:none;font-size:13px}',
  'td.dl a:hover{background:var(--accent);color:#fff}',
  'a{color:var(--blue)}',
  '.name a{color:inherit;text-decoration:none;border-bottom:1px dotted transparent}',
  '.name a:hover{border-bottom-color:var(--accent);color:var(--accent)}',
  'tfoot td{font-weight:700;border-top:2px solid var(--ink);border-bottom:none}',
  '.notes{font-size:14.5px;color:var(--sub)}',
  '.notes li{margin:6px 0}',
  '.links{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0 0;padding:0;list-style:none;font-size:14.5px}',
  '.links a{border:1px solid var(--line);border-radius:8px;padding:6px 12px;text-decoration:none;background:#fff}',
  'footer{margin-top:56px;padding-top:18px;border-top:1px solid var(--line);color:var(--sub);font-size:13px}',
  '@media(max-width:620px){h1{font-size:26px}td.num,th:nth-child(4){display:none}}',
].join('\n')

const body = [
  '<div class="wrap">',
  '  <h1>知乎问答沉淀 · <span class="em">19 册</span>主题合集</h1>',
  '  <p class="lede">把散落在 9 个来源里的回答与专栏文章合并去重后，按主题归档成 19 册可打印 PDF；每一篇都保留原标题、作者、赞数、原文链接。其中 2,465 篇附带一段深度分析。</p>',
  '  <ul class="stats">',
  '    <li><b>' + fmt(total) + '</b><span>篇文章</span></li>',
  '    <li><b>' + rows.length + '</b><span>册（19 主题 + 总览）</span></li>',
  '    <li><b>' + fmt(totalPages) + '</b><span>页</span></li>',
  '    <li><b>' + totalMB + ' MB</b><span>PDF 合计</span></li>',
  '  </ul>',
  '  <h2>分册下载</h2>',
  '  <table><thead><tr><th>#</th><th>册名</th><th class="num">篇数</th><th class="num">页数</th><th class="num">体积</th><th></th></tr></thead>',
  '    <tbody>',
  trs,
  '    </tbody>',
  '    <tfoot><tr><td></td><td>合计</td><td class="num">' + fmt(total) + '</td><td class="num">' + fmt(totalPages) + '</td><td class="num">' + totalMB + ' MB</td><td></td></tr></tfoot>',
  '  </table>',
  '  <h2>口径与限制</h2>',
  '  <ul class="notes">',
  '    <li><b>来源</b>：公开收藏夹 2,291 · 关注流 2,465 · 机构号 778 · 个人主页 281 · 专栏 71 · 首页推荐流 123 · 高赞精选 100 · 躬行客 205 · 公众号 104（合并去重后 6,401 篇）。</li>',
  '    <li><b>图片</b>：PDF 不内嵌图片，每张图以「图 N + 原图地址」保留（语料的图片备选文字在采集阶段已丢失，只能给编号）。</li>',
  '    <li><b>分类</b>：标题 + 正文的加权关键词打分，不是语义模型；「综合与人情」是没有任何主题得分条目的正式主题卷（1,364 篇）。</li>',
  '    <li><b>未解释缺口 62 条</b>：关注流候选与原始数据集差 55 条、公众号未抓完 7 条 —— 采集中间态已删，只能回源重枚举。逐源账见 <a href="' + REPO_URL + '/blob/main/AUDIT.md">AUDIT.md</a>。</li>',
  '    <li><b>版权</b>：正文版权归各原作者，本站仅作个人阅读整理，保留署名与原链；作者要求下架请开 issue。</li>',
  '  </ul>',
  '  <h2>仓库与文档</h2>',
  '  <ul class="links">',
  '    <li><a href="' + REPO_URL + '">GitHub 仓库</a></li>',
  '    <li><a href="' + RAW + 'corpus/corpus-2026-12.zip">语料 zip（30 MB）</a></li>',
  '    <li><a href="' + REPO_URL + '/blob/main/AUDIT.md">来源对账</a></li>',
  '    <li><a href="' + REPO_URL + '/blob/main/COVERAGE.md">脚本覆盖矩阵</a></li>',
  '    <li><a href="' + REPO_URL + '/blob/main/AGENTS.md">维护手册</a></li>',
  '    <li><a href="' + REPO_URL + '/blob/main/scripts/zhihu-archive/LESSONS.md">39 条实测教训</a></li>',
  '  </ul>',
  '  <footer>由 <code>scripts/project/build-site.mjs</code> 生成 · 页数解析自 PDF 的 /Count，篇数来自 series.json</footer>',
  '</div>',
].join('\n')

const html = [
  '<!DOCTYPE html>',
  '<html lang="zh-CN"><head><meta charset="utf-8"/>',
  '<meta name="viewport" content="width=device-width,initial-scale=1"/>',
  '<title>知乎问答沉淀 · 19 册主题合集</title>',
  '<meta name="description" content="6401 篇知乎回答与专栏文章，按 19 个主题归档成 19 册 PDF。"/>',
  '<style>', css, '</style></head><body>', body, '</body></html>',
].join('\n')

mkdirSync(join(REPO, 'site'), { recursive: true })
writeFileSync(join(REPO, 'site/index.html'), html)
writeFileSync(join(REPO, 'site/.nojekyll'), '')
console.log('site/index.html ' + (html.length / 1024).toFixed(1) + ' KB · ' + rows.length + ' 册 · ' + total + ' 篇 · ' + totalPages + ' 页 · ' + totalMB + ' MB')