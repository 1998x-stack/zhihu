# 脚本覆盖与可追溯矩阵

> 每一格 = 「这一步由谁负责」。⚠ = **职责空洞**（没有脚本 / 不在库里 / 没有门）。

| 来源 | 枚举 | 正文 | 图片处理 | 分类 | 排版PDF | 验收 |
| --- | --- | --- | --- | --- | --- | --- |
| 知乎·首页推荐流(≥1万赞) | collect1w.py / feed_api.py / q_harvest.py | stage2.py | （md 内联链接） | classify.py | — | — |
| 知乎·公开收藏夹 | collect.py | extract.py | （md 内联链接） | classify.py / reclassify.py | — | — |
| 知乎·关注流高互动 | ⚠ 无（httpreceiver.mjs 只负责接收） | ⚠ 采集脚本不在库内 | （无图） | classify.mjs | — | verify.mjs |
| 知乎·首页高赞精选 | collect_dom.mjs / feed_as.mjs | content_batch.mjs | zh2md.mjs | classify_feed.mjs | build_pdf.mjs | ⚠ 无 |
| 知乎·个人主页 soulflare-63 | zh links | zh content | zh2md.mjs | zh classify | zh build | zh verify |
| 知乎·腾讯技术工程(机构号) | zh links | zh content | org_pdf.mjs | org/series.mjs | org_pdf.mjs | zh verify |
| 知乎·老慈说水浒(专栏) | zh links | zh content | col_pdf.mjs | col.mjs | col_pdf.mjs | zh verify |
| 知乎·躬行客 | drive.mjs | inject_cookies.mjs(?) | build_pdf.mjs | classify.mjs | build_pdf.mjs | audit_series.mjs |
| 公众号·躬行客系列 | wx.mjs | wx.mjs | wx_pdf.mjs | ⚠ 无（按专辑顺序） | wx_pdf.mjs | ⚠ 无 |

## 职责空洞（这是「结构是否完善」的答案）

- **collection（收藏夹）**：kit 的 source 只有 feed/column/member —— 收藏夹只能走 archive/legacy/xieming/collect.py
- **weixin（公众号）**：kit 没有微信适配器（SKILL 明写），只能走 archive/legacy/weixin/wx.mjs
- **follow 的采集**：follow 语料靠 httpreceiver 接收页面 POST，产生数据的浏览器脚本从未入库
- **三个 Markdown 源从未出过 PDF**：`zhihu` / `xieming` / `follow` 的排版列全是 `—`，它们的内容是本次用 kit 补上的。
- **两个源没有验收**：`zhihu` / `xieming` / `weixin` / `hot1000` 当时都没有 `verify`，只有 `follow` 有 `verify.mjs`。

## 逐步可跑性（现在还能复跑吗）

| 步骤 | 现在能否复跑 | 命令 |
| --- | --- | --- |
| 分类 | ✅ 离线 | `JOB=scripts/project/job.json node scripts/zhihu-archive/bin/zh.mjs classify` |
| 排版 | ✅ 离线 | `… build` / `… build --only <卷>` |
| 验收 | ✅ 离线 | `… verify` |
| 对账 | ✅ 离线 | `node scripts/project/audit-sources.mjs` |
| 枚举/正文 | ⚠ 需要登录态浏览器 | `… links` / `… content`（`collection`、`weixin` 无 source，只能走 archive/legacy） |