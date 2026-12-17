#!/usr/bin/env node
/**
 * rebuild.mjs —— 一条命令从语料重建整本书。
 *
 *   node scripts/project/rebuild.mjs                 # corpus → classify → build → docs → verify
 *   node scripts/project/rebuild.mjs --sample AI     # 只印匹配的卷（出样张）
 *   node scripts/project/rebuild.mjs --skip-corpus   # 语料已就绪，跳过合并
 *
 * 前置：scripts/project/build-corpus.mjs 读的 9 个源目录存在于 --root（默认 /Users/x/Desktop/projects）。
 * 只依赖本地 Markdown / JSON，不联网、不碰浏览器。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, cpSync, readdirSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = dirname(dirname(HERE))
const ZH = join(REPO, 'scripts/zhihu-archive/bin/zh.mjs')
const JOB = join(HERE, 'job.json')
const ARG = process.argv.slice(2)
const has = (f) => ARG.includes(f)
const argOf = (f, d) => { const i = ARG.indexOf(f); return i >= 0 ? ARG[i + 1] : d }

const run = (label, args) => {
  process.stdout.write('\n=== ' + label + ' ===\n')
  execFileSync('node', args, { stdio: 'inherit', env: { ...process.env, JOB } })
}
const t0 = Date.now()

if (!has('--skip-corpus')) run('① 合并语料（9 源 → corpus/）', [join(HERE, 'build-corpus.mjs')])
if (!existsSync(join(REPO, 'corpus/links/articles.json'))) {
  console.error('缺少 corpus/links/articles.json —— 先跑一次不带 --skip-corpus 的重建')
  process.exit(2)
}
run('② 分类并落盘 series.json', [ZH, 'classify', '--write'])
const only = argOf('--sample', '')
run('③ 生成 PDF' + (only ? '（仅 ' + only + '）' : ''), only ? [ZH, 'build', '--only', only] : [ZH, 'build'])
run('④ 生成清单 README/index.csv', [ZH, 'docs'])
run('⑤ 断言式验收', [ZH, 'verify'])

// 把成品 PDF 拷到仓库根的 pdf/（corpus/ 不进 Git，pdf/ 进）
const src = join(REPO, 'corpus/pdf')
const dst = join(REPO, 'pdf')
if (existsSync(src)) {
  mkdirSync(dst, { recursive: true })
  for (const f of readdirSync(src)) if (f.endsWith('.pdf')) cpSync(join(src, f), join(dst, f))
  process.stdout.write('\n已同步 PDF → pdf/（' + readdirSync(dst).filter((f) => f.endsWith('.pdf')).length + ' 册）\n')
}
process.stdout.write('\n总耗时 ' + Math.round((Date.now() - t0) / 1000) + 's\n')
