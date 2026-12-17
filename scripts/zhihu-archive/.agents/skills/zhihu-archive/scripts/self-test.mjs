#!/usr/bin/env node
/**
 * self-test.mjs — 用**自带夹具**证明「验收会失败」。不需要 Chrome、不需要网络、不依赖 /tmp 遗留项目。
 *
 * 以前它 cpSync 一个 /tmp/pb-selftest 基线（那目录只有跑过一次真实抓取才存在），
 * 于是干净 clone 上直接 exit 2 —— 一条永远开不起来的门，等于没有门。
 * 现在基线由 buildBaseline() 现场合成：1 篇正文 + 1 册合法 PDF + 1 个图注。
 *
 * 用法: node scripts/self-test.mjs   (退出码 0 = 全部符合预期)
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, mkdirSync, utimesSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const SKILL_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const KIT = resolve(SKILL_DIR, '../../..')
const ZH = join(KIT, 'bin/zh.mjs')
if (!existsSync(ZH)) { console.error('找不到 CLI: ' + ZH); process.exit(2) }

const results = []
const checks = []
const check = (name, fn) => checks.push([name, fn])
const tail = (s) => String(s).split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 130)

/** 合成一个「有效项目」：verify 必须 exit 0 */
function buildBaseline() {
  const d = mkdtempSync(join(tmpdir(), 'zh-base-'))
  for (const p of ['links', 'tmp_body', 'pdf/html']) mkdirSync(join(d, p), { recursive: true })
  writeFileSync(join(d, 'job.json'), JSON.stringify({
    title: '夹具基线', root: '.', source: 'member', target: 'fixture', limit: 10,
    images: 'links', fullName: '',
    volumes: [{ name: '基线卷', must: ['基线'], boost: [] }, { name: '兜底', must: [], boost: [] }],
  }, null, 1))
  const art = [{ id: '9001', type: 'answer', title: '基线样本', author: '夹具', url: 'https://www.zhihu.com/answer/9001', voteup: 12 }]
  writeFileSync(join(d, 'links/articles.json'), JSON.stringify(art, null, 1))
  writeFileSync(join(d, 'links/series.json'), JSON.stringify([{ name: '基线卷', articles: art }], null, 1))
  writeFileSync(join(d, 'links/enumerate_meta.json'), JSON.stringify({
    source: 'member', target: 'fixture', collected: 1, kept: 1, limit: 10,
    totals: 0, reachedEnd: true, duplicates: 0, truncated: false, sampled: false,
  }, null, 1))
  writeFileSync(join(d, 'tmp_body/9001.json'), JSON.stringify({
    id: '9001', type: 'answer', title: '基线样本', author: '夹具',
    url: 'https://www.zhihu.com/answer/9001', voteup: 12, created: 0,
    md: '这是一篇用于自检的正文。\n\n![image](https://pic1.zhimg.com/v2-abc_720w.jpg?source=x)\n\n结尾。',
  }, null, 1))
  // 合法的最小 PDF：verify 只看 %PDF 头、%%EOF 尾、/Count、/Subtype /Image
  const pdf = [
    '%PDF-1.4',
    '1 0 obj << /Type /Page >> endobj',
    '2 0 obj << /Subtype /Image /Width 1 /Height 1 >> stream endstream endobj',
    '3 0 obj << /Type /Pages /Count 1 /Kids [1 0 R] >> endobj',
    'trailer << /Root 3 0 R >>',
    '%%EOF',
  ].join('\n')
  writeFileSync(join(d, 'pdf/01-基线卷.pdf'), pdf)
  writeFileSync(join(d, 'pdf/00-系列总览.pdf'), pdf)
  writeFileSync(join(d, 'pdf/html/series-01.html'),
    '<html><body><div class="toc">' +
    '<a class="row" href="#a-0"><span class="tnum">01</span><span class="ttitle">基线样本</span></a></div>' +
    '<div class="article" id="a-0"><p>正文</p>' +
    '<span class="imgref"><b>图 1</b> <a href="https://pic1.zhimg.com/v2-abc_720w.jpg?source=x">原图</a></span>' +
    '</div></body></html>')
  writeFileSync(join(d, 'README.md'), '# 夹具基线\n')
  writeFileSync(join(d, 'index.csv'), 'no,type,voteup,title,url\n1,answer,12,基线样本,https://www.zhihu.com/answer/9001\n')
  return d
}

const runVerify = (cwd, env = {}) => {
  try {
    const out = execFileSync('node', [ZH, 'verify'], { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { code: 0, out }
  } catch (e) { return { code: e.status ?? 1, out: String(e.stdout || '') + String(e.stderr || '') } }
}
const fresh = () => buildBaseline()

check('有效项目 verify 退出 0（自带夹具，不依赖遗留目录）', () => {
  const d = fresh(); const r = runVerify(d); rmSync(d, { recursive: true, force: true })
  if (r.code !== 0) throw new Error('期望 0，实际 ' + r.code + ' — ' + tail(r.out))
  return 'exit=0'
})

check('缺正文 / 正文为空 → 退出 1', () => {
  const d1 = fresh(); rmSync(join(d1, 'tmp_body/9001.json'))
  const r1 = runVerify(d1); rmSync(d1, { recursive: true, force: true })
  if (r1.code !== 1) throw new Error('缺正文期望 1，实际 ' + r1.code)
  const d2 = fresh(); writeFileSync(join(d2, 'tmp_body/9001.json'), JSON.stringify({ id: '9001', md: '' }))
  const r2 = runVerify(d2); rmSync(d2, { recursive: true, force: true })
  if (r2.code !== 1) throw new Error('空正文期望 1，实际 ' + r2.code + ' — ' + tail(r2.out))
  return '缺=1 / 空=1'
})

check('枚举被截断 → 退出 1', () => {
  const d = fresh()
  writeFileSync(join(d, 'links/enumerate_meta.json'), JSON.stringify({ source: 'member', collected: 40, kept: 1, limit: 1, totals: 40, truncated: true }))
  const r = runVerify(d); rmSync(d, { recursive: true, force: true })
  if (r.code !== 1) throw new Error('期望 1，实际 ' + r.code)
  return (r.out.match(/枚举完整性[^\n]*/) || [''])[0].slice(0, 50)
})

check('缺交付物 → 退出 1', () => {
  const d = fresh(); rmSync(join(d, 'index.csv'))
  const r = runVerify(d); rmSync(d, { recursive: true, force: true })
  if (r.code !== 1) throw new Error('期望 1，实际 ' + r.code)
  return 'exit=1'
})

check('图注丢失 → 失败；NO_IMG_OK=1 放行', () => {
  const d = fresh()
  const hp = join(d, 'pdf/html/series-01.html')
  const before = readFileSync(hp, 'utf8')
  const stripped = before.replace(/<span class="imgref">[^]*?<\/span>/, '')
  if (stripped === before) throw new Error('夹具失效：html 里没有 imgref')
  writeFileSync(hp, stripped)
  const strict = runVerify(d)
  const lax = runVerify(d, { NO_IMG_OK: '1' })
  rmSync(d, { recursive: true, force: true })
  if (strict.code !== 1) throw new Error('丢图注未失败 (exit=' + strict.code + ')')
  if (lax.code !== 0) throw new Error('NO_IMG_OK=1 未放行 (exit=' + lax.code + ')')
  return '丢=1 / 放行=0'
})

check('清单改动后 PDF 过期 → 退出 1 且原因写「已过期」', () => {
  const d = fresh()
  // 新鲜度有 60s 容差（容忍时钟抖动），夹具必须把差距拉到容差之外：
  // 把 PDF 的 mtime 拨回 5 分钟前，源清单保持当前时间，即清单比成品新。
  const old = new Date(Date.now() - 300000)
  for (const f of ['pdf/01-基线卷.pdf', 'pdf/00-系列总览.pdf']) utimesSync(join(d, f), old, old)
  const r = runVerify(d); rmSync(d, { recursive: true, force: true })
  if (r.code !== 1) throw new Error('清单比 PDF 新却没失败 (exit=' + r.code + ')')
  if (!/已过期/.test(r.out)) throw new Error('原因不明：' + tail(r.out))
  return 'exit=1 · 原因=已过期'
})

check('原文链接是 /api/v4 → 退出 1', () => {
  const d = fresh()
  const a = JSON.parse(readFileSync(join(d, 'links/articles.json'), 'utf8'))
  a[0].url = 'http://www.zhihu.com/api/v4/answers/9001'
  writeFileSync(join(d, 'links/articles.json'), JSON.stringify(a, null, 1))
  const r = runVerify(d); rmSync(d, { recursive: true, force: true })
  if (r.code !== 1) throw new Error('API 链接没被拦下 (exit=' + r.code + ')')
  return (r.out.match(/原文链接[^\n]*/) || [''])[0].slice(0, 50)
})

check('deny 只匹配标题、对兜底卷惰性', async () => {
  const { explain, buildMatcher } = await import(join(KIT, 'lib/classify.mjs'))
  const v1 = [{ name: '甲', must: [], boost: ['烧烤'], deny: ['美国'] }, { name: '兜底', must: [], boost: [], deny: [] }].map(buildMatcher)
  if (explain('美国的烧烤有什么本质区别？', v1).pick !== '兜底') throw new Error('deny 未生效')
  const v2 = [{ name: '甲', must: [], boost: ['烧烤'], deny: [] }, { name: '兜底', must: [], boost: [], deny: ['烧烤'] }].map(buildMatcher)
  if (explain('烧烤', v2).pick !== '甲') throw new Error('兜底卷 deny 竟生效')
  return 'deny 标题命中即排除；兜底卷惰性'
})

const mkHtmlProject = (body) => {
  const d = mkdtempSync(join(tmpdir(), 'zh-html-'))
  writeFileSync(join(d, 'job.json'), JSON.stringify({
    title: 'html 夹具', root: '.', source: 'member', target: 'fixture', limit: 5,
    contentMode: 'html', contentGap: 1, contentRestEvery: 0, images: 'links', fullName: '',
    volumes: [{ name: '甲', must: [], boost: [] }, { name: '兜底', must: [], boost: [] }],
  }, null, 1))
  mkdirSync(join(d, 'links'), { recursive: true })
  mkdirSync(join(d, 'tmp_body'), { recursive: true })
  writeFileSync(join(d, 'links/articles.json'), JSON.stringify([{ id: '111', type: 'answer', title: 'Q', url: 'https://www.zhihu.com/answer/111', voteup: 0 }], null, 1))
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

check('contentMode:html 落盘并带赞数（曾因 TDZ 必崩）', () => {
  const { d, fx } = mkHtmlProject({ id: '111', t: '标题', au: '作者', v: 1234, cr: 0, c: '<p>正文</p>' })
  const r = runContent(d, fx)
  const bp = join(d, 'tmp_body/111.json')
  const wrote = existsSync(bp)
  const b = wrote ? JSON.parse(readFileSync(bp, 'utf8')) : {}
  rmSync(d, { recursive: true, force: true })
  if (r.code !== 0) throw new Error('期望 0，实际 ' + r.code + ' — ' + tail(r.out))
  if (!wrote) throw new Error('exit 0 却没写正文')
  if (Number(b.voteup) !== 1234) throw new Error('赞数未写入 (voteup=' + b.voteup + ')')
  return 'exit=0 + voteup=1234'
})

check('contentMode:html 遇 404：不崩、不写空正文、计入失败', () => {
  const { d, fx } = mkHtmlProject({ err: 404 })
  const r = runContent(d, fx)
  const wrote = existsSync(join(d, 'tmp_body/111.json'))
  rmSync(d, { recursive: true, force: true })
  if (r.code !== 0) throw new Error('期望 0，实际 ' + r.code)
  if (wrote) throw new Error('404 条目竟写出正文')
  if (!/失败 1/.test(r.out)) throw new Error('未计入失败：' + tail(r.out))
  return 'exit=0、无正文、失败 1'
})

for (const [name, fn] of checks) {
  try { results.push(['✅', name, (await fn()) || '']) }
  catch (e) { results.push(['❌', name, e.message.slice(0, 150)]) }
}
console.log('\n== skill 可执行自测 ==')
results.forEach(([m, n, d]) => console.log('  ' + m + ' ' + n + (d ? ' — ' + d : '')))
const bad = results.filter((r) => r[0] === '❌').length
console.log('\n结论: ' + (bad ? '❌ ' + bad + ' 项不符预期' : '✅ 全部符合预期') + '\n')
process.exit(bad ? 1 : 0)