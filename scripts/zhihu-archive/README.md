# 知乎内容归档 Playbook · v2

> **v2 由一次真实任务驱动重写**：采集知乎首页信息流「赞同 > 1000」的 100 篇 → 12 卷 PDF。
> 期间暴露 14 处摩擦（其中 5 处是我的方案本身错了），全部转成设计约束，并用可复跑的命令验证。
> 逐条对照见 [`IMPROVEMENTS.md`](IMPROVEMENTS.md)；历史审查见 [`REVIEW.md`](REVIEW.md)。

---

## 0. TL;DR

```bash
cp templates/job.example.json <项目根>/job.json   # 唯一配置
node bin/zh.mjs preflight                         # ① 自检：通道/登录态/下一步（实测 2.8s）
node bin/zh.mjs all                               # ② 一把梭：枚举→正文→分类→出册→验收
```

单步重跑（全部幂等、断点续传）：

```bash
node bin/zh.mjs links      # 枚举        → links/articles.json
node bin/zh.mjs content    # 抓全文带图   → tmp_body/<id>.json（可中断重跑，只补缺的）
node bin/zh.mjs classify   # 只审计不落盘 → 加 --write 才写 links/series.json
node bin/zh.mjs build      # 出 PDF      → pdf/*.pdf
node bin/zh.mjs verify     # 断言式验收   → 任一不满足即非零退出
node bin/zh.mjs status     # 一眼看进度（被问"进展如何"时先跑这个）
node bin/zh.mjs docs       # 生成 README.md / index.csv
node bin/zh.mjs votes      # 回填赞数    → 只改 links/articles.json（列表接口不给 voteup_count）
node bin/zh.mjs urls       # 离线修原文链接 → 把 /api/v4/… 改成人能打开的页面链接
node bin/zh.mjs classify --explain "<标题>"   # 这条为什么进了这一卷
```

**v2 与 v1 的根本差别**：v1 是一份文档 + 6 个各写各的脚本；v2 是**一个入口 + 一条自检通道 + 一套可解释规则 + 断言式验收**。

---

## 1. v1 是怎么让人难受的（每条摩擦都变成了 v2 的设计）

| # | v1 的失败方式 | 证据 | v2 的设计决定 |
| --- | --- | --- | --- |
| 1 | 默认假设 CDP 端口可用 | `curl 9222` → `Couldn't connect`；`ps` 里参数在、端口不开 | `preflight` 先探测，再决定通道 |
| 2 | 不知道 Chrome 136+ 默认 profile 禁调试端口 | 换独立 `--user-data-dir` 后 1 秒即开 | 把"默认 profile 禁调试"当已知条件，不当故障 |
| 3 | 幻想"复制 Cookie 继承登录态" | `cat DevToolsActivePort` / `cp Cookies` → `Operation not permitted`（macOS TCC） | 明确放弃该路径，改 AppleScript 复用原窗口 |
| 4 | 用 `open -a` 反复拉起用户刚关掉的 Chrome | 日志 `Opening in existing browser session` | 绝不自动重启浏览器；只操作一个 tab |
| 5 | 长任务无输出，用户三次问"进展如何" | 采集任务 3 分钟零打印 | **心跳契约**：所有长任务 ≤4s 一行 |
| 6 | 让用户自己找菜单开 JS 开关 | View→Developer→Allow JavaScript… | `enableJsChannel()` 用 AXPress 自动点亮并复验 |
| 7 | JS 打在"活动 tab"，命中用户当前页面 | `window.__h` 一直为空 | **按 tab 序号定向执行**，杜绝打错页面 |
| 8 | 隐藏 tab 被节流，滚 155 轮拿 0 条 | `raw=0`、`visibilityState=hidden` | 可见性只在**滚动懒加载**处断言，失败给可执行提示 |
| 9 | 想劫持 `fetch` 抓接口，白跑一轮 | 页面走 **Service Worker**，patch 无效 → `raw=0` | 信息流一律 **DOM 解析**，不再尝试劫持 |
| 10 | 逐篇轮询 ≈30s/篇，100 篇要 50 分钟 | 实测 5 篇用了 2.5 分钟 | **批量并发**（默认 5/批）→ 实测 6 篇 6 秒 |
| 11 | 分类规则按"账号/专栏"设计，直接失效 | 兜底桶 **82%** | 分类改 `must/boost/deny` 三级 + 强制审计 |
| 12 | 归属由顺序决定，实体词抢戏 | 「美国BBQ」→军事、「沉迷游戏」→电竞、「刘亦菲」抢走遇袭 | **加权打分 + 可解释平票规则**（§4） |
| 13 | 验收打印 `(null)` 页数 | `/tmp` 不在 Spotlight 索引，`mdls` 恒 null（等 3s 仍 null） | **解析 PDF 的 `/Count`**，与路径无关 |
| 14 | 脚本各写各的，还落错目录 | 5 个脚本 3 套环境变量、用 `sed` 跨行取 WS | 一个 CLI + `lib/` 单一定义（`md.mjs` 是唯一图片规则） |

---

## 2. 先自检，别猜（`zh preflight`）

本机实测输出（Chrome 159，默认 profile，已登录）：

```
== 自检 · 知乎高赞精选（赞同>1000） ==
项目根: /Users/x/Desktop/projects/zhihu-hot-1000
Chrome: 窗口标签 5 个，活动 #1
知乎标签页: #5
CDP 通道: ❌ 不可用（Chrome 136+ 默认 profile 禁调试端口；TCC 阻止读取 Cookie）
AppleScript JS: ✅ 已开启

选用通道: AppleScript（复用你已登录的窗口）
登录态: ✅ AI狂人日记

下一步: node bin/zh.mjs links
```

**2.8 秒**给出确定结论，不再靠人猜。通道决策表：

| 条件 | 通道 | 代价 |
| --- | --- | --- |
| 9222 / `BH_WS` 能拿到 `webSocketDebuggerUrl` | CDP | 需独立 profile ≈ 重新登录 |
| 无端口 + AppleScript JS 可用 | **AppleScript（推荐）** | 复用现有登录态；要求窗口不关 |
| 两者都不可用 | 自动 `enableJsChannel()` 后复验 | 一次性操作，之后免维护 |

通道缓存进 `links/channel.json`，后续命令直接复用。

---

## 3. 一个项目 = 一个 `job.json`

```
<项目根>/
  job.json                # 唯一配置（标题/来源/阈值/主题/分卷规则）
  links/articles.json     # 枚举结果
  links/progress.json     # 正文断点（重跑只补缺的）
  links/series.json       # 分卷结果
  links/channel.json      # 通道缓存
  tmp_body/<id>.json      # 正文 Markdown（含真实图 URL）
  pdf/                    # 00-系列总览 + 01-全集 + 02..分卷
  pdf/html/               # 中间产物
  README.md / index.csv   # 由 zh docs 自动生成
```

- `source`：`column`（专栏，**必须走 `/items`** 才能拿到回答型条目：实测 72 → 71 唯一）、`member`（个人主页，**必须两个端点合取**：`/answers` 用 hex id（实测 256 条）、`/articles` 只认 `url_token`（实测 24 篇，hex id 直接 404））、`feed`（首页信息流，DOM 滚动）。
- `feed` 专用：`threshold`（赞同下限）；`column/member` 专用：`target`（专栏 id / 用户 id 或 url_token）。
- `limit`（按赞数取前 N）对**所有 source 生效**。专栏/个人主页的端点会自报总数（实测个人主页 256 回答 + 24 文章 = 280）：归档数少于总数时写 `truncated: true`，`verify` 直接失败。信息流没有总数，按**抽样**记录（`sampled: true`）并通过验收 —— 报告里要写"抽样"。
- `batch`：**已废弃**（批量预取不可靠，正文逐篇返回）；配置里留着不会报错，但不再生效。

---

## 4. 分类协议（v1 最坑的地方，已重写）

三级规则，全部写在 `job.json`：

```json
{ "name": "时政与社会治理",
  "must":  ["遇袭|身亡|巡视组|维权|立案|通报|配枪"],    // 强特征：命中 +10
  "boost": ["警察","政策","监管","法院","赔偿","举报"], // 普通特征：命中 +1
  "deny":  [] }                                       // 排除：命中即出局
```

**平票可解释，不是玄学**：
1. 分数高者胜；
2. 同分 → 命中词**更长**者胜（更具体）；
3. 再同分 → 关键词在标题中**出现更早**者胜；
4. 仍同分 → 顺序裁决，并在审计里列 ⚠ 平票（提醒补区分词）。

**先审计再落盘**（`classify` 默认只打印，`--write` 才写）：

```
== 分类审计（100 篇，13 卷）==
  消费与生活         11  例: 全是预制菜的萨莉亚，为什么不被骂？
  ...
  兜底「其他杂谈」2 篇 = 2% ✅
```

### 四个历史错配的修复证据（可复跑）

| 标题 | v1 归属 | v2 归属 | v2 依据 |
| --- | --- | --- | --- |
| 为什么有男人三十好几了还在沉迷游戏的快乐？ | 电竞 | **情感与两性** | 各 1 分 → 平票规则 `earlier-in-title` |
| 梁杰财在纽约遇袭身亡，…刘亦菲相继捐款 | 文娱 | **时政** | `must:遇袭\|身亡`=10 压过 `刘亦菲`=1 |
| 如何评价漫画《租借女友》？ | 情感 | **文娱** | `must:漫画`=10 压过 `女友`=1 |
| 美国的 BBQ 和中国的烧烤有什么本质区别？ | 军事 | **消费与生活** | `must:烧烤\|BBQ`=10 压过 `美国`=1 |

排查单条：`node bin/zh.mjs classify --explain "<标题>"` → 打印各卷得分与命中词。

---

## 5. 图片与打印（v1 的有效部分，作为不变式保留）

1. 正文只认**真 `<img>`**，绝不生成占位图；
2. 知乎图统一 `_720w`，正则**必须放行尾部 `?query`**（实测 320/354 张带 query 曾被漏掉；1 张 158,463B → 50,622B）；
3. **同图去重**：basename 归一键，剥掉 `_r/_is/_b/_p/_720w`（71 篇里 51 篇同图双份；354 标记 → 196 唯一；总体积 240MB → 25MB）；
4. 打印前 **`rmSync(pdf)`**，配合真实 Chrome UA + 独立 profile（否则 CDN 567 或挂死）。

**页数不依赖 Spotlight**：`lib/report.mjs` 直接解析 PDF 的 `/Count`（自测 17 页、真实项目 237 页，与历史 `mdls` 值一致）。

主题：`blue / red / brown`（`job.json.theme`）；封面眉标 `eyebrow` 可自定义。

---

## 6. 验收是断言，不是打印

`verify` 任一不满足即非零退出：

1. 枚举唯一性：`ids.size === arts.length`；
2. 正文覆盖：缺一篇即失败；
2b. **枚举完整性**：`truncated === true` 即失败（信息流记 `sampled`，不算截断）；
2c. **赞同数覆盖**：只报数不设断言（列表接口本就不给赞数、feeds 抽样拿不到精确值）；正文副本与清单不同步时点名；
2d. **原文链接形态**：不允许出现 `/api/v4/…`（点开是 403）→ `zh urls` 可离线修，然后重建；
3. 分卷：重复 0、未归卷 0（全集不计）；
4. 每册 PDF：**源里有图就必须渲染出图**（期望数 vs `class="artimg"` vs `/Subtype /Image` 三方对账），且**不早于源**——源包括 `tmp_body` **与 `links/articles.json` / `links/series.json`**（只比正文会漏掉"清单变了 PDF 没重建"）；
5. HTML 抽查：目录锚点数 == 该册篇数；
6. 交付物：`README.md`、`index.csv` 存在。

> 图片断言为**双边约束**：`该册唯一图片数 ≤ 渲染数 ≤ 引用总数`——丢图和凭空造图都会失败（实测曾因去重键吃掉公式图，导致 2121 处引用只渲染出 49 张，而旧规则「PDF 里至少有 1 张图」完全没拦住）。`NO_IMG_OK=1` 可放行。
> 公式（`/equation?tex=`）**必须渲染成文本**，不能当图片：打印用的 Chrome 是独立 profile、无登录态，直取公式图实测 403，会把数学内容悄悄丢光。
> `00-系列总览` 不参与图片断言；任一断言失败都会让进程**非零退出**。

---

## 7. 故障速查（全部实测）

| 现象 | 真实原因 | 处置 |
| --- | --- | --- |
| 端口在命令行但连不上 | Chrome 136+ 默认 profile 禁远程调试 | 换独立 profile，或改 AppleScript |
| `execute javascript` 无返回 | AppleScript JS 开关未开 | `zh preflight`（自动 AXPress 点亮） |
| 滚动很久接口 0 响应 | ① 隐藏 tab 节流 ② 请求走 Service Worker | 前置窗口；**改 DOM 解析**，别劫持 fetch |
| `visibilityState=hidden` | Chrome 窗口被遮挡 | 只影响滚动懒加载；`fetch` 抓正文不受影响 |
| 单篇 30s，批量后 1.2s | 逐次轮询往返开销被放大 | 批量 `Promise.all` + 一次轮询 |
| 兜底桶 >10% | 规则不匹配当前语料 | `--explain` 找抢戏词，补 `must` |
| 页数 `(null)` | 路径未被 Spotlight 索引（`/tmp` 必然） | 用 `/Count` 解析（已内置） |
| 需要重登 / 丢 Cookie | macOS TCC 禁止读 Chrome 数据目录 | 不复制 Cookie，永远复用原窗口 |

---

## 8. 实证结果

| 项目 | 规模 | 结果 | 命令 |
| --- | --- | --- | --- |
| 端到端自测 | 6 篇 / 3 册 | **23 秒**跑完，`verify` 全绿（17 页 / 3 图） | `zh all` |
| 真实项目 `zhihu-hot-1000` | 100 篇 / 13 册 | 全集 237 页 / 68 图；分卷覆盖 100/100、重复 0；**verify 全绿** | `zh verify` |
| 分类治理 | 100 篇 / 12 卷 | 兜底 82% → **2%**；4 处历史错配全部纠正 | `zh classify` |
| 通道自检 | — | **2.8 秒**判定「CDP 不可用 / AppleScript 可用 / 已登录」 | `zh preflight` |
| 三种来源 | 专栏 71 / 个人 280 / 信息流抽样 | 全部枚举成功（专栏 7s、个人 5s） | `zh links` |
| skill 自检 | 18 项断言 | 全绿 | `validate-skill.mjs` |
| skill 可执行自测 | 6 个夹具 | 4 类缺陷均 exit 1、有效项目 exit 0、`NO_IMG_OK=1` 放行 | `self-test.mjs` |
| 截断守卫 | limit=5 vs 端点 280 | verify **exit 1** 并给出准确数字 | `zh verify` |

复跑自测：

```bash
mkdir -p /tmp/pb-selftest && cd /tmp/pb-selftest
cp scripts/project/job.json job.json    # 或 cp job.example.json job.json
# 把 source 改 feed、limit 改 6、volumes 写两卷，然后：
JOB=job.json node scripts/zhihu-archive/bin/zh.mjs all
```

---

## 9. Skill 入口（给新 Agent 用）

本仓库自带一个 harness skill：[`.agents/skills/zhihu-archive/SKILL.md`](.agents/skills/zhihu-archive/SKILL.md)
（含 `references/contracts.md`、`classification.md`、`troubleshooting.md`、`pdf-rendering.md` 与自检脚本 `scripts/validate-skill.mjs`）。

**可发现性（实测）**：项目级 skill 根 = 「向上找到的第一个含 `.git` 的目录」下的 `.agents/skills`。
本仓库有 `.git`，所以只要会话的 cwd 在仓库内，扫描的就是 `<repo>/.agents/skills`。
skill 本体留在 kit 内部（`scripts/zhihu-archive/.agents/skills/zhihu-archive`），
仓库根上放一条软链指向它 —— **必须提交这条软链**，否则技能会在新仓库里静默消失
（悬空软链不会报错，只会让该技能从目录里消失，这是最坏的失败方式）：

```bash
ln -sfn ../../scripts/zhihu-archive/.agents/skills/zhihu-archive .agents/skills/zhihu-archive
```

**不要把 skill 直接搬到仓库根**：两个自检脚本用 `resolve(SKILL_DIR, '../../..')` 定位 kit，
搬上去之后那个路径会变成仓库根，`bin/zh.mjs` 就找不到了（validator 会直接报错）。

自检（两个脚本，都不需要 Chrome）：

```bash
node .agents/skills/zhihu-archive/scripts/validate-skill.mjs   # skill 规范自检（25 项）
node .agents/skills/zhihu-archive/scripts/self-test.mjs        # 10 个夹具证明 verify 会失败（自带夹具）
```

`self-test` 覆盖：有效项目退出 0；缺正文 / 枚举截断 / 缺交付物 / 无图册 退出 1；`NO_IMG_OK=1` 放行；`deny` 语义（只匹配标题 + 兜底卷惰性）。

## 10. 与 v1 模板的关系

`templates/zhihu.mjs / classify.mjs / build_pdf.mjs / verify.mjs` 保留为**参考实现**（注释级坑位说明）。
正式执行用 `bin/zh.mjs`：它把三者收敛成一条流水线，并修掉 v1 的「重复图 / `_720w` 漏 query / `mdls` 依赖 / 静默无进展」四类问题。

版权归原作者所有，产出仅供个人学习整理。
