#!/usr/bin/env node
/**
 * series.mjs — finely classify the 205 articles into 主题/合集 series (细分).
 * writes links/series.json = [{ series, articles:[...] }]
 * Usage: node series.mjs [write|count]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = '/Users/x/Desktop/projects/yi-ge-sha-zi-38-98'
const LINKS = JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8'))

const CN = { 一:1, 两:2, 二:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9, 零:0 }

// convert Chinese numeral (up to 99) to Arabic number
function cnNum(s) {
  if (!s || !/^[零一二两三四五六七八九十]+$/.test(s)) return null
  if (s === '十') return 10
  if (s.includes('十')) {
    const [a, b] = s.split('十')
    const tens = (a ? (a === '十' ? 1 : (CN[a] || 1)) : 1) * 10
    return tens + (b ? CN[b] || 0 : 0)
  }
  return CN[s] != null ? CN[s] : null
}

function numFromTitle(title) {
  let m = title.match(/党史\D{0,4}(\d+)/); if (m) return m[1]
  m = title.match(/党史[ \t　]*([零一二两三四五六七八九十]+)/); if (m) { const n = cnNum(m[1]); if (n != null) return String(n) }
  m = title.match(/毛传\s*(\d+)/); if (m) return m[1]
  m = title.match(/毛传\s*([零一二两三四五六七八九十]+)/); if (m) { const n = cnNum(m[1]); if (n != null) return String(n) }
  return null
}

const RULES = [
  ['党史系列', (t) => /党史/.test(t)],
  ['毛传系列', (t) => /毛传/.test(t)],
  ['毛选与读书笔记', (t) => /毛选|精读毛选|读毛选|矛盾法则/.test(t)],
  ['朱元璋讲史', (t) => /朱元璋|朱重八/.test(t)],
  ['毛泽东与教员', (t) => /毛泽东|教员|长征|四渡赤水|遵义|井冈山|根据地|延安|整风|路线|湘江|革命|奋斗|秋收起义|土改|周期律|斗争/.test(t)],
  ['历史与人物故事', (t) => /陈光|瞿秋白|左宗棠|张士诚|陈友谅|刘伯温|袁世凯|刘邦|纣王|李自成|张居正|史可法|曾国藩|斯大林|赫鲁晓夫|蒋介石|康生|林彪|叶剑英|邓小平|太平天国|袁文才|任弼时|张国焘|纳粹|犹太|二战|清末|民国|古代|王朝|名将|苏联|彭莹玉|元末|南京|合肥|越南|泰国|秦|汉/.test(t)],
  ['读书与认知方法论', (t) => /唯物|辩证法|认知|学习方法|定海神针|杠杆|写作思路|方法论|辩论|教训|沟通|AI|内化/.test(t)],
  ['抗美援朝与战争', (t) => /上甘岭|长津湖|抗美援朝|朝鲜战争|战役|军事|部队|士兵|战场|硬碰硬/.test(t)],
  ['影视评论与杂感', (t) => /雷霆战将|电影|电视剧|番剧|影评/.test(t)],
  ['时事与大国博弈', (t) => /伊朗|特朗普|美国|中美|俄乌|俄罗斯|乌克兰|日本|韩国|印度|朝鲜|欧盟|北约|东盟|RCEP|关税|美元|芯片|孟晚舟|香港|石油|新疆|台湾|入世|脱钩|国会山|白宫|华尔街|霸权|海关总署/.test(t)],
  ['社会与民生百象', (t) => /社会|经济|工人|富士康|农民|农村|生育|人口|养老|医保|社保|房价|内卷|大学生|就业|彩礼|民生|疫情|贫富|反腐|货拉拉|滴滴|监控|消费|心灵|白眼狼/.test(t)],
  ['家国与民族情怀', (t) => /81192|王伟|脊梁|烈士|国魂|家国|看好中国|不看好中国/.test(t)],
  ['时代人物与励志', (t) => /刘秀祥|励志/.test(t)],
]
const OTHER = '综合与其它'

function classify(it) {
  const t = it.title || ''
  for (const [name, test] of RULES) if (test(t)) return name
  return OTHER
}

// sub-component order for equal numbers: 上 < 中 < 下 < 正文 < 写作思路
function subRank(t) {
  if (/写作思路|的思路/.test(t)) return 9
  const m = t.match(/[（(\[\[]\s*(上|中|下)\s*[）)\]\]}]/)
  if (m) return { 上: 0, 中: 2, 下: 4 }[m[1]]
  return 6
}

function buildGroups() {
  const groups = {}
  for (const it of LINKS) {
    const name = classify(it)
    if (!groups[name]) groups[name] = []
    groups[name].push(it)
  }
  const pref = RULES.map((r) => r[0]).concat([OTHER])
  const names = Object.keys(groups).sort((a, b) => {
    const ia = pref.indexOf(a), ib = pref.indexOf(b)
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
  })
  return names.map(k => {
    const arts = groups[k].map((it) => {
      const title = it.title || ''
      const n = numFromTitle(title)
      return { ...it, _n: n, _sub: subRank(title), sortKey: n != null ? String(n).padStart(4, '0') : String(it.updated || it.id) }
    })
    arts.sort((x, y) => {
      if (x._n != null && y._n != null) {
        const c = (+x._n) - (+y._n)
        if (c !== 0) return c
        const s = x._sub - y._sub
        if (s !== 0) return s
        return (x.updated || 0) - (y.updated || 0)
      }
      if (x._n != null) return -1
      if (y._n != null) return 1
      return (x.updated || 0) - (y.updated || 0)
    })
    return { name: k, articles: arts }
  })
}

const MODE = process.argv[2] || 'write'
const groups = buildGroups()
if (MODE === 'count') {
  console.log(JSON.stringify(groups.map((g) => ({ name: g.name, n: g.articles.length })), null, 0))
} else {
  writeFileSync(join(ROOT, 'links/series.json'), JSON.stringify(groups, null, 2))
  console.log(JSON.stringify(groups.map((g) => ({ name: g.name, n: g.articles.length })), null, 0))
}