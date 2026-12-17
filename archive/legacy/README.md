# archive/legacy —— 历史脚本归档（不可直接复跑，仅供追溯）

这些是**四代管线**的一次性脚本，逐目录保留原样。它们记录的是"当时是怎么把内容抓下来的"，
不再维护、也不再被任何流程调用。**当前唯一入口是 [`../scripts/`](../scripts/) 下的 kit。**

> 为什么保留：这批脚本里的坑位注释是 README / IMPROVEMENTS 里每条设计决定的原始证据
> （Service Worker 让 fetch 劫持失效、隐藏 tab 节流、打印前必须删旧 PDF、`mdls` 恒 null……）。
> 删掉它们，后来的人会把同样的问题再踩一遍。

## 目录 → 被谁取代

| 目录 | 内容 | 年代 | 被谁取代 |
| --- | --- | --- | --- |
| `hot1000/` | 11 个一次性 mjs：CDP 信息流采集 → AppleScript 采集 → 正文 → 打印 | 2026-12 | `scripts/zhihu-archive`（`links`/`content`/`build`）|
| `xieming/` | 5 个 Python（收藏夹枚举 / 正文抽取 / 分类 / 重分类 / 统计）+ 2 个 mjs | 2026-08 | `zh.mjs links|content|classify` |
| `follow/` | 11 个离线 node 工具 + `httpreceiver.mjs`（当年唯一的采集入口） | 2026-08 | `zh.mjs` + `build-corpus.mjs` |
| `weixin/` | `wx.mjs` 抓取 / `wx_pdf.mjs` 打印 | 2026-08 | 无（kit 无微信适配器；本仓库只把它的产物合并进附录卷）|
| `lao-cishuo/` `tengxun/` `yi-ge/` | 各项目的专栏/机构号采集与打印脚本 | 2026-08~12 | `zh.mjs` |
| `zhihu.mjs` `classify.mjs` `build_pdf.mjs` `verify.mjs` | playbook v1 的"参考实现"四件套（含 `mdls`+`mdimport` 的旧页数方案）| 2026-12 | `lib/pdf.mjs`、`lib/report.mjs` |

## 三个必须记住的历史缺陷（都在当前 kit 里修掉了）

1. **`feed.mjs` / `collect.mjs` / `feed_as.mjs` 劫持 `fetch`/`XHR` 抓信息流 —— 实测 `raw=0`**：
   知乎请求走 Service Worker，页面内 patch 拿不到任何响应。现在信息流一律 DOM 解析。
2. **`as.mjs` / `feed_as.mjs` 打"活动 tab"**：用户中途切 tab 就会静默打到别的页面。现在按 tab 序号定向执行。
3. **`build_pdf.mjs` 打印前不删旧 PDF**：`existsSync` 会把上一版当成功。现在 `rmSync` 后再印，并校验 `%PDF`/`%%EOF`。

## 不在这里的东西

- 每个项目自己的 `_work/`、`tmp/`、`raw/*.json`、`links/progress.json` 等中间态 **未归档**（按清理决定删除）。
  语料本身以 Release 附件 `corpus-*.zip` 提供。
