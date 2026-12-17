#!/usr/bin/env node
/**
 * self-test.mjs — 用夹具证明「验收会失败」。不需要 Chrome、不需要网络。
 * 覆盖：verify 退出码 / 枚举截断 / 无图放行开关 / 交付物缺失 / 分卷目录一致 / deny 语义
 * 用法: node scripts/self-test.mjs    (退出码 0 = 全部符合预期)
 */
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const SKILL_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const KIT = resolve(SKILL_DIR, '../../..')
const ZH = join(KIT, 'bin/zh.mjs')
const BASE = '/tmp/pb-selftest'   // 已知有效的 6 篇小项目
const results = []
const checks = []
const check = (name, fn) => checks.push([name, fn])
const runAll = async () => {
  for (const [name, fn] of checks) {
    try { const msg = await fn(); results.push(['✅', name, msg || '']) } catch (e) { results.push(['❌', name, e.message.slice(0, 160)]) }
  }
}

const runVerify = (cwd, env = {}) => {
  try {
    const out = execFileSync('node', [ZH, 'verify'], { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { code: 0, out }
  } catch (e) { return { code: e.status ?? 1, out: String(e.stdout || '') + String(e.stderr || '') } }
}
const fresh = (name) => {
  const d = mkdtempSync(join(tmpdir(), 'zh-fixture-'))
  cpSync(BASE, d, { recursive: true })
  return d
}

if (!existsSync(BASE)) { console.error(`缺少基线项目 ${BASE}（先跑一次 zh all）`); process.exit(2) }

check('有效项目 verify 退出 0', () => {
  const d = fresh(); const r = runVerify(d); rmSync(d, { recursive: true, force: true })
  if (r.code !== 0) throw new Error('期望 0，实际 ' + r.code + '\n' + r.out.split('\n').slice(-3).join(' '))
  return 'exit=0'
})

check('缺一篇正文 verify 退出 1', () => {
  const d = fresh()
  const body = readFileSync(join(d, 'links/articles.json'), 'utf8')
  const id = JSON.parse(body)[0].id
  rmSync(join(d, 'tmp_body', id + '.json'))
  const r = runVerify(d); rmSync(d, { recursive: true, force: true })
  if (r.code !== 1) throw new Error('期望 1，实际 ' + r.code)
  return 'exit=1 + ' + (r.out.match(/正文覆盖[^\n]*/) || [''])[0]
})

check('枚举被 limit 截断 verify 退出 1', () => {
  const d = fresh()
  writeFileSync(join(d, 'links/enumerate_meta.json'), JSON.stringify({ source: 'feed', collected: 40, kept: 6, limit: 6, truncated: true }))
  const r = runVerify(d); rmSync(d, { recursive: true, force: true })
  if (r.code !== 1) throw new Error('期望 1，实际 ' + r.code)
  return (r.out.match(/枚举完整性[^\n]*/) || [''])[0].trim()
})

check('缺交付物 verify 退出 1', () => {
  const d = fresh(); rmSync(join(d, 'index.csv'))
  const r = runVerify(d); rmSync(d, { recursive: true, force: true })
  if (r.code !== 1) throw new Error('期望 1，实际 ' + r.code)
  return (r.out.match(/交付物 index\.csv[^\n]*/) || [''])[0].trim()
})

check('源有图但未渲染 → 失败；NO_IMG_OK=1 放行', () => {
  const d = fresh()
  // 去掉 html 里的 artimg（模拟丢图），源 md 里仍有图片引用
  const hp = join(d, 'pdf/html/series-01.html')
  const before = readFileSync(hp, 'utf8')
  const stripped = before.replace(/<img class="artimg"[^>]*>/g, '')
  if (stripped === before) throw new Error('夹具失效：该 html 里没有 artimg')
  writeFileSync(hp, stripped)
  const strict = runVerify(d)
  const lax = runVerify(d, { NO_IMG_OK: '1' })
  rmSync(d, { recursive: true, force: true })
  if (strict.code !== 1) throw new Error('丢图时未失败 (exit=' + strict.code + ')')
  if (lax.code !== 0) throw new Error('NO_IMG_OK=1 未放行 (exit=' + lax.code + ')')
  return '丢图 exit=1 / NO_IMG_OK=0'
})

check('deny 语义：只匹配标题、对兜底卷无效', async () => {
  const { explain, buildMatcher } = await import(join(KIT, 'lib/classify.mjs'))
  const vols = [{ name: '甲', must: [], boost: ['烧烤'], deny: ['美国'] }, { name: '兜底', must: [], boost: [], deny: [] }].map(buildMatcher)
  const denied = explain('美国的烧烤有什么本质区别？', vols)
  if (denied.pick !== '兜底') throw new Error('deny 未生效：' + denied.pick)
  const vols2 = [{ name: '甲', must: [], boost: ['烧烤'], deny: [] }, { name: '兜底', must: [], boost: [], deny: ['烧烤'] }].map(buildMatcher)
  const last = explain('烧烤', vols2)
  if (last.pick !== '甲') throw new Error('兜底卷 deny 竟生效了，与文档不符：' + last.pick)
  return 'deny 匹配标题即排除；写在兜底卷上惰性（实测确认）'
})

// ---- contentMode:"html" 的夹具 ----
// 这条分支此前没有任何门：一个 TDZ 引用错误让它一进去就崩，而 self-test 全绿。
// 现在用 ZH_CHANNEL_FIXTURE 假装通道，跑真实 content 命令，断言"正文落盘且带赞数"。
const mkHtmlProject = (body) => {
  const d = mkdtempSync(join(tmpdir(), 'zh-html-'))
  writeFileSync(join(d, 'job.json'), JSON.stringify({
    title: 'html 夹具', root: '.', source: 'member', target: 'fixture', limit: 5,
    contentMode: 'html', contentGap: 1, contentRestEvery: 0,
    volumes: [{ name: '甲', must: [], boost: [] }, { name: '兜底', must: [], boost: [] }],
  }, null, 1))
  execFileSync('mkdir', ['-p', join(d, 'links'), join(d, 'tmp_body')])
  writeFileSync(join(d, 'links/articles.json'), JSON.stringify([
    { id: '111', type: 'answer', title: 'Q', url: 'https://www.zhihu.com/answer/111', voteup: 0 },
  ], null, 1))
  const fx = join(d, 'fixture.json')
  writeFileSync(fx, JSON.stringify({ body }))
  return { d, fx }
}
const runContent = (cwd, fx) => {
  try {
    const out = execFileSync('node', [ZH, 'content'], { cwd, env: { ...process.env, ZH_CHANNEL_FIXTURE: fx }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { code: 0, out }
  } catch (e) { return { code: e.status ?? 1, out: String(e.stdout || '') + String(e.stderr || '') } }
}

check('contentMode:"html" 能落盘并带上赞数（曾因 TDZ 必崩）', () => {
  const { d, fx } = mkHtmlProject({ id: '111', t: '标题', au: '作者', v: 1234, cr: 0, c: '<p>正文</p>' })
  const r = runContent(d, fx)
  const bp = join(d, 'tmp_body', '111.json')
  const wrote = existsSync(bp)
  const body = wrote ? JSON.parse(readFileSync(bp, 'utf8')) : {}
  rmSync(d, { recursive: true, force: true })
  if (r.code !== 0) throw new Error('期望 exit 0，实际 ' + r.code + ' — ' + r.out.split('\n').filter(Boolean).slice(-2).join(' '))
  if (!wrote) throw new Error('exit 0 但没有写出 tmp_body/111.json')
  if (Number(body.voteup) !== 1234) throw new Error('赞数未从 HTML 通道写入（voteup=' + body.voteup + '）')
  if (!(body.md || '').includes('正文')) throw new Error('正文未转成 markdown')
  return 'exit=0 + voteup=1234 + md 非空'
})

check('contentMode:"html" 遇到 404 条目：不崩、不写空正文、计入失败', () => {
  const { d, fx } = mkHtmlProject({ err: 404 })
  const r = runContent(d, fx)
  const wrote = existsSync(join(d, 'tmp_body', '111.json'))
  rmSync(d, { recursive: true, force: true })
  if (r.code !== 0) throw new Error('期望 exit 0（失败条目不该让整轮崩），实际 ' + r.code + ' — ' + r.out.split('\n').filter(Boolean).slice(-2).join(' '))
  if (wrote) throw new Error('404 条目竟然写出了正文文件')
  if (!/失败 1/.test(r.out)) throw new Error('未在输出里计入失败：' + r.out.split('\n').slice(-3).join(' '))
  return 'exit=0、无正文、失败 1（403 中止路径由 contentGap 节流覆盖，此处不重复跑 80s 重试阶梯）'
})

await runAll()
console.log('\n== skill 可执行自测 ==')
results.forEach(([m, n, d]) => console.log(`  ${m} ${n}${d ? ' — ' + d : ''}`))
const bad = results.filter((r) => r[0] === '❌').length
console.log(`\n结论: ${bad ? '❌ ' + bad + ' 项不符预期' : '✅ 全部符合预期'}\n`)
process.exit(bad ? 1 : 0)
