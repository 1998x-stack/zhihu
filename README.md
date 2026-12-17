# 知乎问答沉淀 · 主题分类合集

把散落在 9 个来源里的 **6,401 篇**知乎回答与专栏文章，合并去重后按 **19 个主题**归档成 **19 册 PDF（18,667 页）**。
来源包括个人主页、专栏、机构号、收藏夹、关注流与首页推荐流；其中 2,465 篇附带一段 LLM 深度分析（一句话摘要 / 核心观点 / 深层解读）。

> 版权归各位作者所有。本仓库仅用于个人阅读、整理与研究，不含任何商业用途。如有侵权请联系删除。

---

## 一、19 册

| # | 册 | 篇数 | 页数 | 体积 |
| --- | --- | --- | --- | --- |
| 00 | 系列总览 | — | 2 | 0.1 MB |
| 01 | AI 与人工智能 | 620 | 2488 | 53.6 MB |
| 02 | 编程与计算机 | 652 | 3803 | 66.9 MB |
| 03 | 数学与理论 | 163 | 515 | 12.6 MB |
| 04 | 硬件与芯片 | 24 | 154 | 4 MB |
| 05 | 科技与互联网 | 314 | 1015 | 22.5 MB |
| 06 | 教育与升学 | 321 | 741 | 16 MB |
| 07 | 职场与就业 | 301 | 589 | 12.5 MB |
| 08 | 财经与投资 | 250 | 623 | 10.4 MB |
| 09 | 时事与社会 | 581 | 1119 | 18 MB |
| 10 | 历史与人物 | 370 | 1192 | 23.5 MB |
| 11 | 军事与武学 | 130 | 354 | 8.9 MB |
| 12 | 影视与书籍 | 98 | 236 | 7.4 MB |
| 13 | 情感与两性 | 435 | 967 | 17.4 MB |
| 14 | 家庭与亲子 | 118 | 347 | 5.7 MB |
| 15 | 心理与情绪 | 137 | 543 | 7.9 MB |
| 16 | 人生感悟与成长 | 434 | 945 | 18.6 MB |
| 17 | 健康与医疗 | 33 | 143 | 4.4 MB |
| 18 | 语言与文化 | 56 | 242 | 6.6 MB |
| 19 | 综合与人情（生活见闻） | 1364 | 2649 | 46 MB |
| | **合计** | **6401** | **18,667** | **363 MB** |

每册都是同一体例：**封面 → 可点目录（01…NN）→ 每篇独立分页**，篇内依次是
标题 → 赞同数 · 作者 · 发布日 → 正文 → 图注 → 原文链接 → （若有）深度分析。

**PDF 里没有内嵌图片**，每张图以 `图 N + 原图地址` 的形式保留（`job.json` 的 `images: "links"`）。
理由：这本书 6,401 篇里有 1.3 万余处图片引用，内嵌会让成品膨胀数倍、并让打印强依赖网络与登录态。
所有原图链接都可用（已逐条校验为可打开的页面地址，0 条 API 端点）。

## 二、语料构成

| 来源 | 平台入口 | 篇数 | 正文形态 |
| --- | --- | --- | --- |
| `xieming-zhihu` | 个人「AI狂人日记」的公开收藏夹 | 2293 | 分类目录 Markdown |
| `zhihu-follow` | 该账号关注问题下的高互动回答（≥100 赞或 ≥20 评论） | 2465 | 分类目录 Markdown + 深度分析 |
| `tengxun-tech-org` | 「腾讯技术工程」机构号 | 778 | `tmp_body` JSON |
| `zhihu-soulflare` | 用户 `soulflare-63` 的回答 | 281 | `tmp_body` JSON |
| `yi-ge-sha-zi-38-98` | 专栏作者「躬行客」 | 205 | Markdown + JSON |
| `zhihu` | 首页推荐流（赞同 ≥ 1 万） | 123 | 分类目录 Markdown |
| `zhihu-hot-1000` | 首页推荐流（赞同 > 1000，取前 100） | 100 | `tmp_body` JSON |
| `lao-cishuo-shuihu` | 专栏「老慈说水浒」 | 71 | `tmp_body` JSON |
| `weixin-gonghangx` | 公众号「躬行客」系列（毛泽东传／苏区／长征／延安／解放战争） | 104 | `wx_body/` Markdown |

合并规则（`scripts/project/build-corpus.mjs`）：

- **去重按 `type:id`**（回答与专栏文章各一套命名空间）：原始 6,420 → 唯一 6,403，17 组跨源重复合并为一条，保留正文最长的一份并合并来源标注。
- **不按标题去重**：有 382 个标题在不同问题下重复出现，按标题合并会误删真实内容。
- **剔空壳**：只剔除正文不足 20 字且无深度分析的 2 篇。
- **修原文链接**：4 个来源原本存的是 `/api/v4/…` 接口地址（点开 403），在语料层统一改写为可打开的页面地址（278 条）。
- 4 个来源没有赞数（机构号、专栏、公众号），因此 6,401 篇里 5,240 篇有赞同数，其余显示为「—」。

## 三、怎么复现

```bash
git clone https://github.com/1998x-stack/zhihu && cd zhihu

# 语料不在 Git 里，先取 Release 附件
curl -LO https://github.com/1998x-stack/zhihu/releases/download/corpus-2026-12/corpus-2026-12.zip
unzip -q corpus-2026-12.zip            # → corpus/{links,tmp_body}

# 一条命令重印整本书（分类 → 19 册 PDF → 清单 → 断言式验收）
node scripts/project/rebuild.mjs --skip-corpus
```

只需要 Node（≥18）与本地 Chrome；不联网、不登录、不碰浏览器自动化。

```bash
# 单卷重印（改词表后只印一册，约 30 秒）
JOB=scripts/project/job.json node scripts/zhihu-archive/bin/zh.mjs build --only "数学"

# 分类审计：分布、兜底率、平票、以及"这条为什么进了这一卷"
JOB=scripts/project/job.json node scripts/zhihu-archive/bin/zh.mjs classify
JOB=scripts/project/job.json node scripts/zhihu-archive/bin/zh.mjs classify --explain "为什么会熬夜？"
```

## 四、仓库结构

```
pdf/                      19 册成品 + 总览（18,667 页 / 363 MB）
scripts/
  zhihu-archive/          通用知乎归档 kit（也能归档别的账号/专栏/信息流）
    bin/zh.mjs            唯一入口：preflight links content classify build votes urls docs verify status
    lib/                  通道(apple) 分类(classify) HTML→MD(md) 排版(pdf) 心跳与验收(report)
    .agents/skills/       harness skill：SKILL.md + 5 篇 references + 2 个自检脚本
  project/                本项目：job.json（19 卷词表）/ build-corpus / rebuild / 分类审计
archive/legacy/           四代历史脚本，逐目录注明"被谁取代"
```

`scripts/README.md` 是脚本的总入口说明。

## 五、可验证性

这本书的每一册都经过断言式验收（`zh verify`，任一不满足即非零退出）：

```
1) 枚举 6401 条，唯一 6401                      ✅
2) 正文覆盖 6401/6401                           ✅
2b) 枚举完整性（无截断、非抽样）                 ✅
2c) 赞同数覆盖 5240/6401（4 类来源本就不给赞数） ✅
2d) 原文链接 6401/6401 为可打开页面              ✅
3) 分卷 19 册 · 覆盖 6401/6401 · 重复 0 · 未归卷 0 ✅
4) 20 个 PDF：页数、体积、新鲜度、图片引用数三方对账 ✅
5) 每册 HTML 目录锚点数 == 该册篇数               ✅
6) 交付物 README / index.csv                     ✅
```

两个不需要浏览器与网络的自检门：

```bash
node scripts/zhihu-archive/.agents/skills/zhihu-archive/scripts/validate-skill.mjs   # 25 项 skill 规范断言
node scripts/zhihu-archive/.agents/skills/zhihu-archive/scripts/self-test.mjs        # 8 个夹具：证明 verify 真的会失败
```

## 六、已知限制

1. **图注只有编号**：原始语料的图片备选文字几乎全是 `image`（采集阶段就丢了），所以图注只能给「图 N + 原图地址」，没有图下说明。要真图注只能重新抓页面。
2. **赞同数不完整**：机构号／专栏／公众号 4 个来源的接口不返回赞数；首页推荐流的赞数是四舍五入值（页面显示「1.2 万」）。
3. **分类是标题 + 正文的加权关键词打分**，不是语义模型。「综合与人情」这一卷（1364 篇）就是没有明确主题的生活见闻，属正常的兜底，不是垃圾桶——它只收没有任何其他卷得分的条目。
4. **平票 73 条**靠"命中词更长 → 标题中更早出现 → 卷序"裁决，可用 `classify --explain` 逐条查。
5. 语料共 6,401 篇，但只有 2,465 篇带深度分析（其余来源没有这一层）。

---

整理与工具都在本仓库内，欢迎提 issue 指出归类错误——附上标题即可，我可以用 `classify --explain` 定位到具体关键词。
