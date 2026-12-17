#!/usr/bin/env node
/**
 * validate-skill.mjs — 自检本 skill 是否符合 DSH skill 规范与自身承诺。
 * 覆盖：frontmatter、命名正则、description 触发式写法、相对链可解析、CLI 子命令真实存在、
 *       openai.yaml 对齐、占位符残留、references 全部被 SKILL.md 引用。
 * 用法: node scripts/validate-skill.mjs   （退出码 0 = 全部通过）
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { relative as rel } from 'node:path'

const SKILL_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const KIT = resolve(SKILL_DIR, '../../..')
const fails = [], warns = [], passes = []
const P = (m) => passes.push(m), F = (m) => fails.push(m), W = (m) => warns.push(m)

// ---- 1. frontmatter ----
const md = readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8')
const fm = md.match(/^---\n([\s\S]*?)\n---\n/)
if (!fm) F('SKILL.md 缺少 YAML frontmatter')
const raw = fm ? fm[1] : ''
const field = (k) => (raw.match(new RegExp(`^${k}:\\s*(.+)$`, 'm')) || [])[1] || ''
const name = field('name').trim(), desc = field('description').trim()
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) F(`name 不合法: "${name}"`)
else P(`name 合法: ${name}`)
if (name !== SKILL_DIR.split('/').pop()) F(`name(${name}) 与目录名不一致`)
else P('name 与目录名一致')
if (!desc) F('description 为空')
else if (!/^Use when\b/.test(desc)) W('description 未以 "Use when" 开头（触发语义弱）')
if (desc.length < 80) W(`description 偏短 (${desc.length})，触发覆盖可能不足`)
if (desc.length > 700) W(`description 偏长 (${desc.length})，会挤占目录预算`)
if (desc && /^Use when/.test(desc) && desc.length >= 80) P(`description 触发式且长度 ${desc.length}`)

// ---- 2. 正文承诺 ----
const body = md.slice(fm ? fm[0].length : 0)
for (const must of ['preflight', 'verify', 'classify --write', 'job.json']) {
  if (body.includes(must)) P(`正文覆盖关键字: ${must}`)
  else F(`正文缺少关键环节: ${must}`)
}
const invariants = (body.match(/^\d+\.\s/gm) || []).length
if (invariants < 8) W(`不变量条目偏少 (${invariants})`)
else P(`不变量 ${invariants} 条`)

// ---- 2b. 触发边界与报告规范（skill 质量硬要求）----
if (/Do not use/i.test(body)) P('声明了不适用场景（避免误触发）')
else F('缺少 "Do not use" 触发边界，skill 易被误触发')
if (/Report|回复|最终报告/i.test(body)) P('包含交付报告规范')
else F('缺少交付报告规范（新 Agent 会漏报证据）')
// kit 定位：以前只正则匹配 "ZH_KIT=/Users/…"（从没校验过路径是否还存在，搬到 scripts/ 后文档指向死路径也照样 ✅）。
// 现在改成**真的解析一次**：SKILL 目录 ../../.. 必须能找到 bin/zh.mjs，否则直接失败。
const kitRoot = resolve(SKILL_DIR, '../../..')
const kitEntry = resolve(kitRoot, 'bin/zh.mjs')
if (existsSync(kitEntry)) P('kit 定位可解析: ' + rel(kitRoot, kitEntry))
else F('kit 定位失败：' + kitEntry + ' 不存在（文档里的相对解析规则已过期）')
if (!/ZH_KIT=/.test(body)) F('未声明 ZH_KIT（新 Agent 无法从文档得知如何定位 kit）')
else P('声明了 ZH_KIT 解析方式')
if (/<kit>/i.test(body)) F('正文仍在使用未定义的 <kit> 占位符')

// ---- 3. 链接可解析 ----
const links = [...md.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]).filter((u) => !/^https?:/.test(u))
for (const l of links) {
  const p = resolve(SKILL_DIR, l.split('#')[0])
  if (!existsSync(p)) F(`链接失效: ${l} → ${relative(SKILL_DIR, p)}`)
}
if (links.length) P(`相对链接 ${links.length} 条全部可解析`)

// ---- 4. references 全被引用 ----
const refDir = join(SKILL_DIR, 'references')
if (existsSync(refDir)) {
  for (const f of readdirSync(refDir)) {
    if (!md.includes(`references/${f}`)) F(`references/${f} 未被 SKILL.md 引用（可发现性缺失）`)
  }
  P(`references ${readdirSync(refDir).length} 个文件均被引用`)
}

// ---- 4b. references 内部链接 ----
if (existsSync(refDir)) {
  let bad = 0
  for (const f of readdirSync(refDir)) {
    const t = readFileSync(join(refDir, f), 'utf8')
    for (const m of t.matchAll(/\]\(([^)]+)\)/g)) {
      const u = m[1]
      if (/^https?:/.test(u)) continue
      const p = resolve(refDir, u.split('#')[0])
      if (!existsSync(p)) { F(`references/${f} 链接失效: ${u}`); bad++ }
    }
  }
  if (!bad) P('references 内部链接全部可解析')
}

// ---- 5. CLI 子命令真实存在 ----
const cli = join(KIT, 'bin/zh.mjs')
if (!existsSync(cli)) F(`找不到 CLI: ${cli}`)
else {
  const src = readFileSync(cli, 'utf8')
  const tStart = src.indexOf('const table = {')
  const tEnd = src.indexOf('\n}', tStart)
  const tableSrc = tStart >= 0 ? src.slice(tStart, tEnd > 0 ? tEnd : src.length) : ''
  const cmds = [...tableSrc.matchAll(/^\s*([a-zA-Z][a-zA-Z0-9]*)(?=\s*[:,])/gm)].map((m) => m[1])
  const claimed = [...body.matchAll(/zh\.mjs"?\s+(?:--explain\s+"[^"]*"\s*)?([a-z]+)/g)].map((m) => m[1])
  if (!claimed.length) F('SKILL.md 未引用任何 CLI 子命令（新 Agent 无从下手）')
  const unknown = [...new Set(claimed)].filter((c) => !cmds.includes(c))
  if (unknown.length) F(`SKILL.md 引用了不存在的子命令: ${unknown.join(', ')}`)
  else if (claimed.length) P(`引用的子命令全部存在 (${[...new Set(claimed)].join(', ')})`)
}

// ---- 5b. 文档与 CLI 的 source 一致性 ----
const ksrc = readFileSync(join(KIT, 'bin/zh.mjs'), 'utf8')
const sources = [...new Set([...ksrc.matchAll(/cfg\.source === '([a-z]+)'/g)].map((m) => m[1]))]
const readme = existsSync(join(KIT, 'README.md')) ? readFileSync(join(KIT, 'README.md'), 'utf8') : ''
for (const src of sources) {
  if (!body.includes(src)) F(`CLI 支持 source=${src}，但 SKILL.md 未提及`)
  if (!readme.includes(src)) F(`CLI 支持 source=${src}，但 README 未提及`)
}
if (sources.length) P(`source 文档一致性: ${sources.join(', ')}`)

// ---- 6. openai.yaml 对齐 ----
const oa = join(SKILL_DIR, 'agents/openai.yaml')
if (!existsSync(oa)) W('缺 agents/openai.yaml（Codex 侧展示信息）')
else {
  const y = readFileSync(oa, 'utf8')
  for (const k of ['display_name', 'short_description', 'default_prompt']) {
    if (!new RegExp(`${k}:`).test(y)) F(`openai.yaml 缺 ${k}`)
  }
  const dn = (y.match(/display_name:\s*"(.+?)"/) || [])[1] || ''
  const sd = (y.match(/short_description:\s*"(.+?)"/) || [])[1] || ''
  if (dn.length > 40) W(`display_name 过长 (${dn.length})`)
  if (sd.length > 80) W(`short_description 过长 (${sd.length})`)
  if (/default_prompt:/.test(y) && !y.includes('$' + name)) W('default_prompt 未引用 $skill-name')
  if (!fails.some((f) => f.includes('openai.yaml'))) P('openai.yaml 三个字段齐备且长度合规')
}

// ---- 7. 占位符 ----
const allText = [md, ...(existsSync(refDir) ? readdirSync(refDir).map((f) => readFileSync(join(refDir, f), 'utf8')) : [])].join('\n')
const marks = ['TODO', 'TBD', 'FIXME', 'lorem ipsum', 'XXX']
const found = marks.filter((m) => new RegExp(m, 'i').test(allText))
if (found.length) F(`存在占位符: ${found.join(', ')}`)
else P('无占位符')

// ---- 7b. 命令可照抄：zh.mjs 调用必须走已定义的 kit 路径 ----
const fences = [...md.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1])
const calls = fences.flatMap((f) => f.split('\n').filter((l) => l.includes('zh.mjs') && !l.trim().startsWith('#')))
const undef = calls.filter((l) => !/\$ZH_KIT|\$\{ZH_KIT\}|^ZH_KIT=|\/Users\//.test(l))
if (undef.length) F(`命令未使用已定义的 kit 路径: ${undef[0].trim().slice(0, 60)}`)
else P(`${calls.length} 条 zh.mjs 命令均使用 $ZH_KIT 或绝对路径`)

// ---- 7c. 逃出 skill 目录的链接必须绝对 ----
const escaping = [...md.matchAll(/\]\((\.\.\/[^)]+)\)/g)].map((m) => m[1])
if (escaping.length) F(`存在指向 skill 目录外的相对链接（软链下失效）: ${escaping[0]}`)
else P('跨目录链接均为绝对路径')

// ---- 7d. 可执行证明脚本 ----
const st = join(SKILL_DIR, 'scripts/self-test.mjs')
if (!existsSync(st)) F('缺 scripts/self-test.mjs（无法证明验收会失败）')
else if (!md.includes('scripts/self-test.mjs')) F('self-test.mjs 未在 SKILL.md 中被要求执行')
else P('自测脚本存在且被 SKILL.md 要求运行')

// ---- 7e. 宿主前提与中文触发词 ----
if (/macOS/i.test(desc)) P('description 声明了宿主前提（macOS）')
else F('description 未声明宿主前提（本 kit 只在 macOS + 已登录 Chrome 下成立）')
if (/知乎/.test(desc)) P('description 含中文触发词（知乎）')
else W('description 缺中文触发词，中文提示可能命中不到')

// ---- 7f. 节流参考必须存在且被引用 ----
const thp = join(SKILL_DIR, 'references/throttling.md')
if (!existsSync(thp)) F('缺 references/throttling.md（限流/载荷预算知识没有沉淀）')
else if (!md.includes('throttling.md')) F('throttling.md 未被 SKILL.md 引用')
else P('限流参考存在且被引用')

// ---- 8. 体积 ----
// 渐进披露考核的是 SKILL.md 本身；references 本来就该承载细节（体积不设上限，只报数）
const skWords = md.split(/\s+/).length
const refWords = allText.split(/\s+/).length - skWords
if (skWords > 1400) F(`SKILL.md 本体 ${skWords} 词过胖（>1400），细节应下沉 references`)
else P(`SKILL.md 本体 ${skWords} 词 / references ${refWords} 词（渐进披露合理）`)

// ---- 输出 ----
console.log(`\n== skill 自检: ${name} ==`)
passes.forEach((p) => console.log('  ✅ ' + p))
warns.forEach((w) => console.log('  ⚠ ' + w))
fails.forEach((f) => console.log('  ❌ ' + f))
console.log(`\n结论: ${fails.length ? '❌ 失败 ' + fails.length + ' 项' : '✅ 通过'}（警告 ${warns.length}）`)
process.exit(fails.length ? 1 : 0)
