# AGENTS.md · 维护与扩写手册

> 面向「以后要往这个仓库加内容或改工具」的人或 agent。**先读完这三份再动手**：
> [`README.md`](README.md)（读者视角）→ [`scripts/README.md`](scripts/README.md)（脚本总入口）→ [`scripts/zhihu-archive/LESSONS.md`](scripts/zhihu-archive/LESSONS.md)（39 条实测教训，即"为什么代码长这样"）。

## 0. 三条铁律

1. **不许让门变绿**：改完必须三道门全绿（见 §3）。任何"我先跳过验收"的改动都不接受。
2. **数字必须带出处**：账目、页数、篇数、缺口，一律能指到文件或命令输出。估算法要标注"估算"。
3. **删东西要留账**：删条目 → `corpus/links/dropped.jsonl` 记 id 与原因；删脚本 → 进 `archive/legacy/` 并注明被谁取代。

## 1. 目录与数据流

```
pdf/                     成品：19 册 + 总览（提交进 Git）
corpus/                  语料（只提交 zip，解压目录 gitignore）
  corpus-2026-12.zip     6401 篇正文 + 清单 + dropped/audit 台账
  links/articles.json    全量清单（唯一的"账本"）
  links/series.json      19 卷分卷结果
  links/dropped.jsonl    合并阶段被剔除的条目（逐 id）
  links/audit.json       逐源四层对账结果
  tmp_body/<id>.json     单篇正文（md 字段是 Markdown）
scripts/zhihu-archive/   通用 kit（bin/zh.mjs 唯一入口 + 5 lib + skill）
scripts/project/         本项目配置（job.json 19 卷词表 / build-corpus / rebuild / audit）
archive/legacy/          四代历史脚本，逐目录注明"被谁取代"
AUDIT.md / COVERAGE.md / gaps.csv   对账与覆盖矩阵（生成物）
```

数据流：`9 个源 → build-corpus 合并去重 → corpus/links/articles.json + tmp_body → classify 分卷 → series.json → build 渲染 → pdf/ → verify 断言`

## 2. 命令表

| 目的 | 命令 | 需要浏览器 |
| --- | --- | --- |
| 一条命令重印整本书 | `node scripts/project/rebuild.mjs --skip-corpus` | 否 |
| 只重建语料（合并去重） | `node scripts/project/build-corpus.mjs` | 否（读 `../` 下 9 个源目录）|
| 逐源对账 + 覆盖矩阵 | `node scripts/project/audit-sources.mjs` | 否 |
| 分类审计 | `JOB=scripts/project/job.json node scripts/zhihu-archive/bin/zh.mjs classify` | 否 |
| 查某条为什么进这卷 | `… classify --explain "标题关键词"` | 否 |
| 单卷重印 | `… build --only 数学` | 否 |
| 验收 | `… verify` | 否 |
| 抓新内容 | `… links` / `… content` | **是**（登录态 Chrome）|

退出码：`0` 通过 · `1` 断言失败 · `2` 配置/参数错 · `3` 未登录 · `4` 兜底率超 10% 拒绝落盘 · `6` 被限流中止。

## 3. 三道门（提交前必须全绿）

```bash
JOB=scripts/project/job.json node scripts/zhihu-archive/bin/zh.mjs verify   # 1..6 + 3b 断言
node scripts/zhihu-archive/.agents/skills/zhihu-archive/scripts/validate-skill.mjs   # skill 规范 25 项
node .agents/skills/zhihu-archive/scripts/self-test.mjs                     # 10 个夹具（证明门会红）
```

`verify` 断言清单：① 枚举唯一 ② 正文覆盖 ②b 枚举完整 ②c 赞数覆盖 ②d 原文链接可打开 ③ 分卷无重漏 ③b 来源对账 ④ PDF 页数/体积/新鲜度/图片引用 ⑤ 目录锚点 == 篇数 ⑥ 交付物齐备。

## 4. 三种常见任务

### A. 加一篇（最常见）
1. 把正文放进语料：`corpus/tmp_body/<id>.json` 写入 `{id,type,title,author,url,voteup,created,md}`；
2. 在 `corpus/links/articles.json` 追加同 id 的清单项（`sources` 写来源 key）；
3. `classify --write` → `build --only <卷>` → `verify`。
> 若走抓取路线，用 `zh content` 而不是手写，它会带限流与心跳。

### B. 加一卷（新主题）
1. 改 `scripts/project/job.json` 的 `volumes`：`{name, must:[], boost:[], deny:[]}`；
2. `classify` 看兜底率与平票，`classify --explain "某条"` 核对归属；
3. **兜底率 >10% 时 `classify --write` 会拒绝落盘**（exit 4）—— 要么调词表，要么正式把兜底卷命名成真实主题卷；
4. 同步更新 `README.md` 的册表与 `scripts/project/classify-review.md`。

### C. 加一个来源
1. 在 `scripts/project/build-corpus.mjs` 的 `SRC` 表里加一项（payload 形态：md 树 / tmp_body）；
2. 在 `scripts/project/audit-sources.mjs` 的 `SRC` 与 `OWNER` 表里加同一 key（**否则对账会出现孤儿**）；
3. 跑 `build-corpus --report` 看分布，再 `audit-sources` 看是否平账；
4. 若要在 kit 里支持直接抓取，需在 `bin/zh.mjs` 加 `source` 分支 + `未知 source` 报错 + validator 的 source 一致性检查。

## 5. 数据契约

- `articles.json` 每条：`{id, type, title, author, url, voteup, comments, created, platform, source, sources[], sourceCat, album, hasAnalysis}`。
- **去重键是 `type:id`**，绝不是标题：全书 386 个标题重复、覆盖 3004 篇（最大 21 个回答同题），按标题去重会毁掉语料。
- `url` 必须是可打开的页面地址（`/answer/<id>` 或 `zhuanlan/p/<id>`），**不能是 `/api/v4/…`**（点开就是 403）。
- 图片体例由 `job.json.images` 决定：`embed`（内嵌）/ `links`（图注 + 原图链接，本书采用）。拼错会 exit 2。
- 赞数四种写法（`likes/votes/voteup`）在合并层归一；**缺失不等于 0**，不许回填成 0。

## 6. 排版契约

- A4，页边距 20/17/19/17mm，正文 10.8pt / 行高 1.86，标题宋体；每册 = 封面 → 可点目录 → 逐篇分页。
- 目录锚点数必须等于该册篇数（`verify` ⑤）；卷号取**文件名里的编号**，不是数组下标（跳卷会错位）。
- 同名标题在目录里带 `（k/n）` 后缀；正文短于 200 字却 ≥1000 赞的条目打 `⚠ 正文疑为截断` 标记（实测 192 篇）。
- 页数一律解析 PDF 的 `/Count`，不用 `mdls`（`/tmp` 不在 Spotlight 索引内，会读到 null）。

## 7. 风格约定

- 文档与提交信息用中文；代码注释解释**为什么**，不复述"做了什么"。
- 数字一律用实测值并标注环境（如"本机实测"）；估算必须写"估算"。
- 新增/修改文档后跑 `validate-skill.mjs`：SKILL.md 本体 ≤1400 词，细节下沉到 `references/`。

## 8. 禁忌（每条都有血）

| 不要 | 原因 |
| --- | --- |
| patch `window.fetch` / `XHR` | 知乎 Service Worker 会让它静默失效（实测 `raw=0`）|
| 复制 Cookie、重启用户的浏览器 | macOS TCC 硬墙；且违反"不替用户动浏览器" |
| 对「活动 tab」执行 JS | 会打到用户别的页面；必须按 tab 序号定向 |
| 按标题去重 | 386 个标题重复覆盖 47% 的语料 |
| 把 `fullName` 留成非空 | 会多印一册「全集」把整本重印一遍（30k 页 → 18.7k 页的由来）|
| 用 `NO_IMG_OK=1` 让图片断言过关 | 它放行全部断言，等于没有门；应改 `job.json.images` |
| 只跑 `build` 不跑 `verify` | 清单改了但 PDF 没重建，只有新鲜度断言能抓 |
| 提交 `corpus/` 解压目录 / `pdf/html/` | 已被 gitignore；语料只走 zip |
| 把 skill 搬到仓库根 | `resolve(SKILL_DIR, ../../..)` 会指向仓库根，找不到 CLI |
| 从 `templates/` 抄旧脚本 | playbook 的 `templates/` 是四份第二实现，已故意不入库 |

## 9. 改动后的检查清单

1. 三道门全绿（§3）；
2. 若改了语料：`node scripts/project/audit-sources.mjs` 重跑，`AUDIT.md` / `COVERAGE.md` / `gaps.csv` / `corpus/links/audit.json` 一起更新；
3. 若改了语料或 PDF：重打 `corpus/corpus-2026-12.zip`（`zip -q -r … corpus/links corpus/tmp_body corpus/manifest.json -x "*/pdf/*"`）；
4. 若改了册表/口径：同步 `README.md`、`scripts/README.md`、`scripts/project/classify-review.md`；
5. 提交信息写清"改了什么 + 为什么 + 怎么验证"。

## 10. 故障索引

| 症状 | 看这里 |
| --- | --- |
| 启动就卡住 / 9222 不通 | `zh preflight`；`references/troubleshooting.md` |
| 403 / `code 10003` 频繁 | `references/throttling.md`（约 150 次调用后限流，两条通道独立）|
| 某篇没进目录 / 分卷不对 | `classify --explain`；`scripts/project/classify-review.md` |
| PDF 页数对不上 / 图片数不符 | `references/pdf-rendering.md`；`verify` ④⑤ 的失败原因分行看 |
| 来源数目对不上 | `node scripts/project/audit-sources.mjs` → `AUDIT.md` 的四层账 |

## 11. 发布

- 主线 `main`；成品与语料一起提交（单文件最大 66.9 MB，未触 GitHub 100 MB 硬限）。
- 定版打 tag：`git tag -a v1.x.y -m "…" && git push origin main --tags`。
- 站点：`gh-pages` 分支（只放 `index.html` 与 `.nojekyll`，PDF 走 raw 链接，站点体积 <100 KB）。
