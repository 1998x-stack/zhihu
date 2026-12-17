#!/usr/bin/env node
/** split_vol.mjs — 把 71 条内容按人物/主题分为 6 卷 + 生成全集 + series.json（分卷顺序：全集在最前） */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const ROOT = '/Users/x/Desktop/projects/lao-cishuo-shuihu'
const BODY = join(ROOT, 'tmp_body')
const arts = JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8'))

// 卷规则：标题关键词 → 卷名（从上到下，命中即止）
const VOLS = [
  { name: '鲁智深卷', kws: ['鲁智深', '鲁达', '花和尚', '镇关西', '五台山', '金翠莲', '李忠', '郑屠', '周通', '鲁提辖'] },
  { name: '林冲卷', kws: ['林冲', '林教头', '洪教头', '小衙内', '朱仝', '雷横', '休妻'] },
  { name: '武松卷', kws: ['武松', '武大郎', '西门庆', '鸳鸯楼', '打虎', '玉兰', '武种松'] },
  { name: '杨志卷', kws: ['杨志', '吹牛买车', '生辰纲', '黄泥岗', '卖刀'] },
  { name: '宋江与招安卷', kws: ['宋江', '招安', '晁盖', '九天玄女', '石碣', '座次', '天罡', '地煞', '梁山泊', '梁山上', '文英雄', '扈三娘', '高俅'] },
  { name: '水浒群像与细节', kws: [] },
]
// 特殊物：'生辰纲'/'黄泥岗' 归杨志卷；'王“崇' clean（王伦词条不该卷）
function pick(t) { for (const v of VOLS) { if (v.kws.some(k => t.includes(k))) return v.name } return '水浒群像与细节' }
const vol = {}
for (const a of arts) { const vn = pick(a.title || ''); (vol[vn] = vol[vn] || []).push(a) }
// 顺序：鲁 → 林 → 武 → 杨志 → 宋江 → 群像；然后全集
const order = VOLS.map(v => v.name).filter(n => vol[n] && vol[n].length)
const series = order.map(n => ({ name: n, articles: vol[n].map(a => ({ id:a.id, title:a.title, url:a.url, updated:a.updated, created:a.created })) }))
series.unshift({ name: '水浒传全集', articles: arts.map(a => ({ id:a.id, title:a.title, url:a.url, updated:a.updated, created:a.created })) })
// 卷内顺序：按列表顺序(与全集一致)
writeFileSync(join(ROOT, 'links/series.json'), JSON.stringify(series, null, 1))
console.log('vols:', series.map(x => `${x.name}=${x.articles.length}`).join(' | '))
console.log('count sum:', series.reduce((s,x)=>s+x.articles.length,0))
