#!/usr/bin/env node
// yi-ge-sha-zi-38-98 — generate README.md with real stats after build.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = '/Users/x/Desktop/projects/yi-ge-sha-zi-38-98'

// gather per-category counts from the built dirs
function categoryCounts() {
  const out = []
  for (const d of readdirSync(ROOT)) {
    const p = join(ROOT, d)
    if (!existsSync(p) || !statSync(p).isDirectory()) continue
    if (['scripts', 'tmp', 'links', 'chrome-profile', 'main-profile'].includes(d)) continue
    const files = readdirSync(p).filter((f) => f.endsWith('.md'))
    if (files.length) out.push([d, files.length])
  }
  out.sort((a, b) => b[1] - a[1])
  return out
}

function seriesGroups() {
  // title prefix groupings — derive series clusters by checking title starts
  const groups = {
    '【历史·党史系列】': ['党史', '历史', '风起三', '中共'],
    '【历史·毛传系列】': ['毛传', '毛爷爷'],
    '【毛选·读书笔记】': ['毛选', '矛盾法则'],
    '【现实·城乡打工】': ['工人', '富士康', '打工', '农民工', '流水线'],
    '【时事评论】': ['伊朗', '特朗普', '美国', '以色列', '俄乌', '中国', '为何', '为什么'],
    '【军事历史】': ['上甘岭', '抗美援朝', '长津湖', '战争'],
    '【人物·故事】': ['林彪', '陈光', '瞿秋白', '教员', '毛泽东'],
  }
  const counts = {}
  const bodies = []
  const bodyDir = join(ROOT, 'tmp_body')
  for (const fn of readdirSync(bodyDir)) {
    if (!fn.endsWith('.json')) continue
    try { bodies.push(JSON.parse(readFileSync(join(bodyDir, fn), 'utf8'))) } catch {}
  }
  for (const group of Object.keys(groups)) {
    let c = 0
    for (const b of bodies) {
      for (const k of groups[group]) if ((b.title || '').includes(k)) { c++; break }
    }
    counts[group] = c
  }
  return counts
}

const cats = categoryCounts()
const total = cats.reduce((a, c) => a + c[1], 0)
const series = seriesGroups()

const readme = [
  '# yi-ge-sha-zi-38-98 —— 「躬行客」知乎专栏文章的完整归档',
  '',
  `抓取并整理用户 [https://www.zhihu.com/people/yi-ge-sha-zi-38-98/posts](https://www.zhihu.com/people/yi-ge-sha-zi-38-98/posts)（躬行客）的全部公开文章，共 **${total} 篇**，转存为 Markdown，并按主题分类归档。`,
  '',
  '## 采集口径',
  '',
  '- 来源：`https://www.zhihu.com/api/v4/members/yi-ge-sha-zi-38-98/articles`（登录态下页面内抓取）+ `zhuanlan.zhihu.com/p/{id}` 逐篇正文。',
  '- 范围：API 可枚举公开文章 **' + total + '** 篇（接口 totals 计数为 256，其中含私有/不可见条目，无法抓取的 51 篇不在本归档内）。',
  '- 正文提取：逐篇在真实浏览器中打开文章页，解析 `.Post-RichTextContainer` 富文本并转为 Markdown（保留标题/段落/引用/图片链接/加粗）。',
  '- 每篇 `.md` 均含 YAML 头（title / type / author / url / votes / comments / category）+ 正文。',
  '',
  '## 目录结构',
  '',
  '```',
  'yi-ge-sha-zi-38-98/',
  '├── README.md          # 本说明',
  '├── index.csv          # 全部文章清单',
  '├── links/             # 文章链接清单（盘点数据）',
  '├── tmp_body/          # 正文中间产物（md 原文）',
  '├── scripts/           # 采集/分类/构建脚本',
  '└── <分类目录>/        # 按主题分类的 .md 文件，命名：<标题>_<文章id>.md',
  '```',
  '',
  '## 分类分布',
  '',
  '| 分类 | 篇数 |',
  '| --- | --- |',
  ...cats.map(([c, n]) => `| ${c} | ${n} |`),
  '| **合计** | **' + total + '** |',
  '',
  '## 主要系列',
  '',
  ...Object.entries(series).map(([g, n]) => `- ${g}: ${n} 篇`),
  '',
  '## 免责声明',
  '',
  '正文版权归原作者（躬行客）所有，本目录仅用于个人阅读、整理与归档。',
  '',
].join('\n')

writeFileSync(join(ROOT, 'README.md'), readme, 'utf8')
console.log('README written; total', total)