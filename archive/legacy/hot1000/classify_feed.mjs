#!/usr/bin/env node
/**
 * classify_feed.mjs v2 — 知乎高赞 100 篇（信息流混合领域）分类分卷
 * 规则自上而下、命中即止；目标：兜底桶 <10%（playbook §6 要求）
 * 用法: node scripts/classify_feed.mjs [write]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
const ROOT = dirname(dirname(new URL(import.meta.url).pathname))
const arts = JSON.parse(readFileSync(join(ROOT, 'links/articles.json'), 'utf8'))

const VOLS = [
  { name: '体育与赛事', kws: ['世界杯','阿根廷','德甲','欧冠','奥运','球队','比赛','球员','梅西','C罗','NBA','联赛','冠军','教练','樊振东','刘翔','女篮','足球','篮球'] },
  { name: '游戏与电竞', kws: ['游戏','电竞','LPL','战队','JackeyLove','玩家','手游','主机','Steam','开黑','外挂','主播','国区'] },
  { name: '文娱与影视', kws: ['电影','电视剧','剧集','漫威','复联','漫画','动漫','京剧','成龙','王力宏','明星','娱乐圈','综艺','相声','音乐','演唱会','演员','导演','新三国','刘亦菲','景甜','红楼梦','石头记','小说','功夫片','漫剧','首映','剧情','角色','哈利·波特','哪吒','电视台','电台','播出','龙餐馆','徐福','祁同伟','梁璐','一词','网络用语','梗','风评'] },
  { name: '时政与社会治理', kws: ['巡视组','警察','配枪','维权','政策','短剧','监管','政府','中央','贪','官员','市委书记','统计局','通知','规定','立法','法院','赔偿','举报','纪委','处分','通报','遇袭','身亡','捐款','新闻','案件','立案'] },
  { name: '消费与生活', kws: ['萨莉亚','预制菜','烧烤','BBQ','旗袍','汉服','美食','旅游','吃饭','餐厅','饮食','穿搭','价格','性价比','咖啡','奶茶','体检','健康','睡眠','减肥','养生','骨灰','人间','钓鱼','杠精','开怀大笑','名字','优雅','买房','住宅'] },
  { name: '军事与国际', kws: ['航母','岛链','俄乌','战争','苏联','冷战','美军','美方','林肯号','珍宝岛','斯大林','豫湘桂','日军','军队','武德','核','国际','外交','美国','日本','德国','犹太人','阿拉伯','蒙古','新疆','台湾','国籍','全球','边境','国防','希特勒','俘虏','战役','世界大战','英国拒之门外','第三世界'] },
  { name: '经济与投资', kws: ['美联储','黄金','定投','纳指','股票','炒股','美股','巴菲特','减持','娃哈哈','停工','企业','经营','投资','基金','房价','房地产','涨价','经济','通胀','利率','理财','市场','生意','积蓄','房子','胖东来','老板','员工','利润','创业','负债'] },
  { name: '科技与互联网', kws: ['开源','开发者','技术栈','AI','大模型','人工智能','互联网','程序员','软件','算法','项目','产品','App','平台','数字','智能','自动驾驶','芯片','华为','任正非','领域','知识'] },
  { name: '历史与人文', kws: ['千叟宴','汉景帝','周亚夫','钱学森','朱令','王朝','周期律','乾隆','清朝','明朝','宋朝','古代','历史','皇帝','将军','文人','哲学','宗教','考古','儒','百家','三国','水浒','良家子','饥荒'] },
  { name: '情感与两性', kws: ['男生','女生','男友','女友','老公','老婆','结婚','恋爱','相亲','渣男','情绪','分手','婚姻','彩礼','婆媳','暗恋','夫妻','男朋友','女朋友','异性','嫁','娶','恋爱脑','女孩子','女性','男人','小孩','孩子','育儿','激素','养育','夫妻'] },
  { name: '职场与成长', kws: ['体制内','职场','工作','领导','同事','加班','升职','面试','简历','裁员','中年','道理','成长','兴趣','学习','自律','认知','聪明','情绪管理','能力','外企','内卷','豪气','英雄气'] },
  { name: '人物与话题', kws: ['释永信','李新野','金龟子','卢诗翰','qdd','隋坡','大瓜','三观','崔丽丽','网红','知友','知乎用户'] },
  { name: '其他杂谈', kws: [] },
]

function pick(title) { for (const v of VOLS) { if (v.kws.length && v.kws.some((k) => title.toUpperCase().includes(k.toUpperCase()))) return v.name } return VOLS[VOLS.length - 1].name }

const bucket = {}
for (const a of arts) { const n = pick(a.title || ''); (bucket[n] = bucket[n] || []).push(a) }
const order = VOLS.map((v) => v.name).filter((n) => bucket[n] && bucket[n].length)
console.log('== 分布 ==')
for (const n of order) console.log(`  ${n}: ${String(bucket[n].length).padStart(3)}`)
const other = (bucket['其他杂谈'] || []).length
const pct = (other / arts.length * 100).toFixed(1)
console.log(`  —— 合计 ${arts.length}；兜底「其他杂谈」${other} 篇 = ${pct}% ${other / arts.length < 0.1 ? '✅' : '⚠ 需继续补词'}`)
if (other / arts.length >= 0.1) (bucket['其他杂谈'] || []).forEach((a) => console.log('   未命中: ' + a.title.slice(0, 42)))

if (process.argv[2] === 'write') {
  const series = order.map((n) => ({ name: n, articles: bucket[n].slice().sort((a, b) => b.voteup - a.voteup).map((a) => ({ id: a.id, title: a.title, url: a.url, created: a.created, updated: a.updated, voteup: a.voteup, author: a.author })) }))
  series.unshift({ name: '高赞精选全集', articles: arts.slice().sort((a, b) => b.voteup - a.voteup).map((a) => ({ id: a.id, title: a.title, url: a.url, created: a.created, updated: a.updated, voteup: a.voteup, author: a.author })) })
  writeFileSync(join(ROOT, 'links/series.json'), JSON.stringify(series, null, 1))
  console.log('\nwrote series.json: ' + series.map((s) => `${s.name}=${s.articles.length}`).join(' | '))
}