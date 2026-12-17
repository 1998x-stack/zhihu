// lib/classify.mjs — 加权打分分类（must 强特征 / boost 弱特征 / deny 排除），并提供单条解释器
// 为什么不用"关键词列表+顺序"：实测「沉迷游戏」被顺序判给电竞而非情感、「美国BBQ」被判给军事、
// 「如何评价文章《…》」被《》误判进文娱 —— 顺序是脆的，分数才可解释、可审计。
//
// 合并语料（6401 篇 / 9 来源）的两个教训：
//  ① 只看标题 → 兜底 34.5%：大量标题本身没有主题特征（「你越来越沉默的原因是什么？」）
//  ② 正文不加门槛 → 错配：一个泛词就能抢走条目（「洗钱」被判进家庭亲子、「俄罗斯崛起」被判进芯片）
// 因此正文证据是**有门槛的辅助证据**，不是与标题同权的分数：
//   标题命中：must=10 / boost=1（全权计分，参与平票裁决，唯一能独立定归属的证据）
//   正文命中：每个主题统计"命中的不同 must 模式数"；只有 ≥2 个（或 1 个 must + ≥4 个 boost）
//             才允许该卷用正文得分（must=3/boost=0.5）。门槛不过的卷，正文不产生任何分数。
const MUST_W = 10, BOOST_W = 1
const BODY_MUST_W = 3, BODY_BOOST_W = 0.5
const BODY_CAP = 4000
const BODY_GATE_MUST = 2      // 正文必须命中 ≥2 个不同 must 模式
const BODY_GATE_BOOST = 4     // 或 1 个 must + ≥4 个 boost

export function buildMatcher(vol) {
  const re = (l) => (l || []).map((p) => (p instanceof RegExp ? p : new RegExp(p, 'i')))
  return { name: vol.name, must: re(vol.must), boost: re(vol.boost), deny: re(vol.deny) }
}

/** 返回 {name, score, hits:[], denied:bool} 的完整评分过程；body 可选 */
export function explain(title, vols, body) {
  const t = String(title || '')
  const b = String(body || '').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').slice(0, BODY_CAP)
  const rows = vols.map((v) => {
    if (v.deny.some((r) => r.test(t))) return { name: v.name, score: -1, hits: [], denied: true }
    const hits = []
    let score = 0, maxLen = 0, minPos = Infinity
    // —— 标题证据
    for (const [list, w, tier] of [[v.must, MUST_W, 'must'], [v.boost, BOOST_W, 'boost']]) {
      for (const r of list) {
        const m = t.match(r)
        if (!m) continue
        score += w
        hits.push((tier === 'must' ? 'must:' : '') + r.source)
        if (m[0].length > maxLen) maxLen = m[0].length
        if (m.index < minPos) minPos = m.index
      }
    }
    const titleScore = score
    // —— 正文证据（有门槛）
    if (b) {
      const bMust = v.must.filter((r) => r.test(b)).length
      const bBoost = v.boost.filter((r) => r.test(b)).length
      const gate = bMust >= BODY_GATE_MUST || (bMust >= 1 && bBoost >= BODY_GATE_BOOST)
      if (gate) {
        score += bMust * BODY_MUST_W + bBoost * BODY_BOOST_W
        if (bMust) hits.push('body-must×' + bMust)
        if (bBoost) hits.push('body-boost×' + bBoost)
      }
    }
    return { name: v.name, score, titleScore, hits, denied: false, maxLen, minPos }
  })
  const fallback = rows[rows.length - 1]
  const live = rows.slice(0, -1).filter((r) => !r.denied)
  const best = live.reduce((a, x) => (x.score > a.score ? x : a), { name: fallback.name, score: 0, hits: [] })
  let winners = live.filter((r) => r.score === best.score && r.score > 0)
  let tieRule = null
  if (winners.length > 1) {
    const byLen = winners.filter((w) => w.maxLen === Math.max(...winners.map((x) => x.maxLen)))
    if (byLen.length !== winners.length) { winners = byLen; tieRule = 'longer-keyword' }
    if (winners.length > 1) {
      const byPos = winners.filter((w) => w.minPos === Math.min(...winners.map((x) => x.minPos)))
      if (byPos.length !== winners.length) { winners = byPos; tieRule = 'earlier-in-title' }
    }
  }
  const pick = winners.length === 1 ? winners[0].name : (best.score > 0 ? best.name : fallback.name)
  return { pick, best, rows, tie: winners.length > 1 ? winners.map((w) => w.name) : null, tieRule }
}

export function classifyOne(title, vols, body) { return explain(title, vols, body).pick }

export function classifyAll(arts, volumes, bodyOf) {
  const vols = volumes.map(buildMatcher)
  const bucket = new Map(); const ties = []
  for (const a of arts) {
    const e = explain(a.title, vols, bodyOf ? bodyOf(a) : '')
    if (!bucket.has(e.pick)) bucket.set(e.pick, [])
    bucket.get(e.pick).push(a)
    if (e.tie) ties.push({ title: a.title, tie: e.tie })
  }
  return { vols, bucket, ties }
}

export function audit(arts, volumes, bodyOf) {
  const { vols, bucket, ties } = classifyAll(arts, volumes, bodyOf)
  const fallbackName = vols[vols.length - 1].name
  const fb = (bucket.get(fallbackName) || []).length
  const pct = +(fb / Math.max(1, arts.length) * 100).toFixed(1)
  const perBucket = [...bucket.entries()].map(([name, list]) => ({ name, count: list.length, sample: list.slice(0, 3).map((a) => a.title.slice(0, 34)) }))
  const unmatched = (bucket.get(fallbackName) || []).map((a) => a.title)
  return { total: arts.length, perBucket, fallbackName, fallback: fb, fallbackPct: pct, ok: pct < 10, ties, unmatched }
}

/** fullName 为空/undefined 时不出"全集"卷（调用方不能写 || '全集'，见 IMPROVEMENTS ㊵） */
export function toSeries(arts, volumes, fullName, bodyOf) {
  const { vols, bucket } = classifyAll(arts, volumes, bodyOf)
  const order = vols.map((v) => v.name).filter((n) => (bucket.get(n) || []).length)
  const series = order.map((n) => ({ name: n, articles: bucket.get(n).slice().sort((a, b) => (b.voteup || 0) - (a.voteup || 0)) }))
  if (fullName) series.unshift({ name: fullName, articles: arts.slice().sort((a, b) => (b.voteup || 0) - (a.voteup || 0)) })
  return series
}
