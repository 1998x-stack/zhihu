#!/usr/bin/env node
/**
 * series.mjs v2 — 腾讯技术工程机构号分类（标题+摘要，规则优先级由上到下，越具体越靠前）。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = '/Users/x/Desktop/tengxun-tech-org'
const arts = JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8'))

const GROUPS = [
  { name: 'Harness与AI工程化', re: ['Harness', 'Vibe Coding', 'Agentic', 'AI Coding', '工程化实战', '端到端工程', '研发全流程', '代码生成率', 'SkillHub', 'AI工程', 'AI原生', '工作流', 'Cursor', 'CodeBuddy', 'AI编程', '结对编程', '低代码', 'AI代码'] },
  { name: 'Skill与提示词', re: ['Skill', 'Skills', '提示词', 'Prompt', '上下文压缩', 'Skill工程'] },
  { name: 'Agent框架与架构', re: ['Agent', '智能体', 'OpenClaw', 'Claude', 'Codex', '插件', 'MCP', '多智能体', '工具编排'] },
  { name: '大模型与推理', re: ['大模型', 'LLM', '推理', '混元', 'Hy3', 'Hy4', 'Token', 'token', '评测', 'Benchmark', '训练', 'Infra', '量化', '浮点', '多模态', '算力', '微调', 'finetune', 'ChatGPT', 'DeepSeek', 'RAG', 'Deep Research', 'Transformer'] },
  { name: 'AI与行业认知', re: ['AI的前世', 'AI趋势', 'AI 历史', 'AI未来', 'AI 2026', 'AI 应用', 'AI繁荣', '开源项目', '推荐系统', '编程语言发展史', 'Embedding模型', 'AI原理', 'AI 画画', 'AI 绘画', 'AIGC', 'AI BI', 'Stable Diffusion', 'GPU', '元宇宙', '机器学习', '知识体系'] },
  { name: '大数据与搜索', re: ['Flink', 'Spark', 'Hudi', 'ClickHouse', 'Hive', '数仓', '数据仓库', '数据平台', '数据管理', '搜索引擎', '检索', 'TurboSearch', 'OLAP', 'ETL', '知识图谱', '推荐系统'] },
  { name: '音视频与多媒体', re: ['音视频', '视频', '直播', 'TRTC', '播放器', '编解码', '帧率', 'RTC', 'CDN', '流媒体', '转码', '多媒体', 'webrtc'] },
  { name: '云原生与容器', re: ['K8s', 'Kubernetes', '容器', 'docker', '云原生', 'Serverless', 'FaaS', 'Istio', 'ServiceMesh', 'Ray', 'GaiaStack', 'kubeCon'] },
  { name: '前端与跨端', re: ['前端', '跨端', '小程序', 'React', 'Vue', 'Web', '浏览器', 'CSS', 'Canvas', 'WebAssembly', 'Flutter', 'Kuikly', 'H5'] },
  { name: '后端与分布式', re: ['后端', '中间件', '微服务', 'RPC', '消息', 'Kafka', 'Redis', 'MySQL', 'MongoDB', '数据库', '存储', '缓存', 'etcd', 'gRPC', '分布式', '一致性', '调度', '网关', 'CMS', '队列'] },
  { name: '编程语言与基础', re: ['Rust', 'C++', 'C 语言', 'Golang', 'Go 语言', 'Java', 'Python', 'JavaScript', 'TypeScript', 'SQL', 'DDD', '设计模式', '数据结构', '算法', '操作系统', 'Linux', '内核', 'TCP', 'HTTP', '网络', 'GC', '垃圾回收', '并发', '线程', '进程', '协程', '内存', 'Git', 'ProtoBuf', '编译', '链接', '运行时', '调试', 'IO', '脚本'] },
  { name: '性能与稳定性', re: ['性能', '优化', '压测', 'QPS', '容灾', '故障', '稳定性', '高可用', 'SRE', '监控', '可观测', '告警', '延迟', '卡顿', '限流'] },
  { name: '安全与合规', re: ['安全', '漏洞', '攻防', '加固', '隐私', '加密', '风控', '防爬', '验证码', '零信任', 'SDL', '合规', '盗取'] },
  { name: '工程效能与DevOps', re: ['DevOps', 'CI', 'CD', '流水线', '工程效能', '研发效能', '度量', '交付', '平台化', '自动化测试', '测试', '混沌', 'Review'] },
  { name: '组织与成长', re: ['团队', '组织', '成长', '方法论', '协作', '技术管理', '复盘', '工程师', '文化', '程序媛', '鹅厂', '腾讯技术'] },
  { name: '腾讯云产品生态', re: ['腾讯云', '微信', '小程序', '企业微信', '视频号', 'QQ', '腾讯会议', '互动'] },
]

// v3: 只按标题匹配（避免摘要里的泛词把文章拉进错误大类）
function match(T) {
  for (const g of GROUPS) {
    if (g.re.some((kw) => T.includes(kw))) return g.name
  }
  return '综合与其他'
}

if (process.argv[2] === 'samples') {
  const map = {}
  for (const a of arts) { const c = match(a.title || ''); (map[c] = map[c] || []).push(a.title + ' ｜' + (a.excerpt || '').slice(0, 40)) }
  for (const k of Object.keys(map)) {
    console.log('\n## ' + k + ' (' + map[k].length + ')')
    map[k].slice(0, 12).forEach((t) => console.log('   ', (t || '').slice(0, 56)))
  }
  process.exit(0)
}

const bins = {}
const un = []
for (const a of arts) {
  const T = (a.title || '') + ' ' + (a.excerpt || '')
  const c = match(T)
  bins[c] = (bins[c] || 0) + 1
  if (c === '综合与其他') un.push(a.title)
}
console.log('=== 分桶（' + arts.length + '，仅按标题） ===')
Object.entries(bins).sort((x, y) => y[1] - x[1]).forEach(([k, v]) => console.log(String(v).padStart(4), k))
console.log('=== 综合残留 前24 ===')
un.slice(0, 24).forEach((t) => console.log('  ', (t || '').slice(0, 56)))

if (process.argv[2] === 'write') {
  const order = Object.keys(bins).filter((k) => bins[k] > 0)
  const map = {}
  for (const n of order) map[n] = { name: n, articles: [] }
  for (const a of arts) {
    const c = match((a.title || '') + ' ' + (a.excerpt || ''))
    map[c].articles.push({ id: a.id, title: a.title, excerpt: a.excerpt, updated: a.updated, url: a.url, _n: null, _sub: 0 })
  }
  // 册内按发布时间升序（旧→新），使序号 01..N 有意义且连续
  for (const n of order) map[n].articles.sort((x, y) => (Number(x.updated) || 0) - (Number(y.updated) || 0))
  writeFileSync(join(ROOT, 'links/series.json'), JSON.stringify(order.map((n) => map[n]), null, 1))
  console.log('wrote', order.length, 'series')
}