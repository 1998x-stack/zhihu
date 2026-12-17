#!/usr/bin/env node
// yi-ge-sha-zi-38-98 — build final library: category dirs + .md per article + index.csv.
// Usage: node build.mjs [write|count]
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { classify, sanitize } from './classify.mjs'

const ROOT = '/Users/x/Desktop/projects/yi-ge-sha-zi-38-98'
const BODY = join(ROOT, 'tmp_body')
const OUTCSV = join(ROOT, 'index.csv')
const MODE = process.argv[2] || 'write'
const q = (v) => JSON.stringify(String(v ?? ''))

function loadAll() {
  const items = []
  for (const fn of readdirSync(BODY)) {
    if (!fn.endsWith('.json')) continue
    try { items.push(JSON.parse(readFileSync(join(BODY, fn), 'utf8'))) } catch {}
  }
  return items
}

function classifyIt(it) {
  return classify(it.title || '', it.title || '', it.md || '')
}

function loadLinks() {
  const f = join(ROOT, 'links', 'articles.json')
  if (!existsSync(f)) return {}
  const m = {}
  for (const it of JSON.parse(readFileSync(f, 'utf8'))) m[String(it.id)] = it
  return m
}

function cleanMd(s) {
  return String(s || '')
    .replace(/^\*+[ \t]*$/gm, '')   // stray emphasis-only lines
    .replace(/^-+[ \t]*$/gm, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}

function build() {
  const byCat = {}
  const rows = []
  const links = loadLinks()
  let n = 0
  for (const it of loadAll()) {
    const title = (it.title || '').trim() || ('文章-' + it.id)
    const cat = classifyIt(it)
    byCat[cat] = (byCat[cat] || 0) + 1
    const dd = join(ROOT, cat)
    mkdirSync(dd, { recursive: true })
    const fname = `${sanitize(title.slice(0, 50))}_${it.id}.md`
    const url = it.url || `https://zhuanlan.zhihu.com/p/${it.id}`
    const li = links[String(it.id)] || {}
    const vote = it.vote || li.voteup || 0
    const comment = it.comment || li.comment || 0
    const md = cleanMd(it.md)
    const head = [
      '---',
      `title: ${q(title)}`,
      'type: 文章',
      `author: ${q(it.author || '躬行客')}`,
      `url: ${q(url)}`,
      `votes: ${vote}`,
      `comments: ${comment}`,
      `article_id: ${it.id}`,
      `category: ${q(cat)}`,
      '---',
      '',
      `# ${title}`,
      '',
      `> 作者 ${it.author || '躬行客'} · 赞同 ${vote} · 评论 ${comment} · [原文链接](${url})`,
      '',
      '## 正文',
      '',
      md || '（正文暂缺）',
      '',
    ].join('\n')
    writeFileSync(join(dd, fname), head, 'utf8')
    rows.push([it.id, cat, title, it.author || '躬行客', vote, comment, url, it.updated || li.updated || '', (it.excerpt || li.excerpt || '')])
    n++
  }
  const csv = ['article_id,category,title,author,votes,comments,url,updated,excerpt']
    .concat(rows.map((r) => r.map((c) => {
      c = String(c).replace(/"/g, '""')
      return /[",\n]/.test(c) ? '"' + c + '"' : c
    }).join(',')))
    .join('\n')
  writeFileSync(OUTCSV, csv + '\n', 'utf8')
  writeFileSync(join(ROOT, 'tmp', 'build-result.json'), JSON.stringify({ total: n, byCat }, null, 1))
  return { total: n, byCat }
}

if (MODE === 'count') {
  const byCat = {}
  for (const it of loadAll()) { const c = classifyIt(it); byCat[c] = (byCat[c] || 0) + 1 }
  console.log(JSON.stringify({ total: loadAll().length, byCat }, null, 1))
} else {
  console.log(JSON.stringify(build(), null, 1))
}