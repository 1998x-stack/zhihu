# scripts/ —— 两层：通用工具 + 本次项目

这本书由左边的通用 kit 产出，右边是本项目自己的配置与入口。**日常只需要一个命令**：

```bash
node scripts/project/rebuild.mjs        # 语料 → 分类 → PDF → 清单 → 验收（约 20 分钟）
```

## 从哪读起

- `../AGENTS.md` — **维护与扩写手册**：加一篇 / 加一卷 / 加一源怎么做、禁忌清单、提交前检查表
- `zhihu-archive/LESSONS.md` — **39 条实测教训**（含 playbook 的 R1–R7 归宿）：为什么代码长这样，删掉哪条保证会复发
- `zhihu-archive/SKILL.md` 与 `references/` — 给 agent 的操作契约与细节
- `../AUDIT.md` / `../COVERAGE.md` — 逐源对账与脚本覆盖矩阵（生成物）

## 目录

```
scripts/
├── zhihu-archive/          ← 通用 kit（也能归档别的知乎账号/专栏/信息流）
│   ├── bin/zh.mjs          ← 唯一入口：preflight links content classify build votes urls docs verify status all
│   ├── lib/                ← apple(通道) classify(打分) md(HTML→MD) pdf(排版) report(心跳+验收)
│   ├── .agents/skills/zhihu-archive/   ← harness skill（SKILL.md + 5 篇 references + 2 个自检脚本）
│   └── README.md           ← kit 自己的设计说明（v1 十四条摩擦 → v2 的设计决定）
└── project/                ← 本项目
    ├── job.json            ← 19 卷主题词表（must / boost / deny）+ images:"links"
    ├── build-corpus.mjs    ← 把 9 个来源合并成一份语料（去重、剔空壳、修原文链接）
    ├── rebuild.mjs         ← 一条命令跑完：corpus → classify --write → build → docs → verify
    └── classify-review.md  ← 分类审计快照（分布 / 兜底抽样 / 词表全文）
```

历史脚本不在这里，见 [`../archive/legacy/`](../archive/legacy/README.md)（逐目录注明"被谁取代"）。

## 语料从哪来（9 个来源，6401 篇）

| 来源目录 | 平台 | 篇数 | 正文形态 |
| --- | --- | --- | --- |
| `xieming-zhihu` | 知乎·收藏夹 | 2293 | 分类目录 md |
| `zhihu-follow` | 知乎·关注流（含深度分析） | 2465 | 分类目录 md |
| `tengxun-tech-org` | 知乎·机构号 | 778 | `tmp_body` json |
| `zhihu-soulflare` | 知乎·个人 | 281 | `tmp_body` json |
| `yi-ge-sha-zi-38-98` | 知乎·躬行客 | 205 | 两者都有 |
| `zhihu` | 知乎·首页≥1万赞 | 123 | 分类目录 md |
| `zhihu-hot-1000` | 知乎·首页高赞 | 100 | `tmp_body` json |
| `lao-cishuo-shuihu` | 知乎·专栏 | 71 | `tmp_body` json |
| `weixin-gonghangx` | 公众号·躬行客 | 104 | `wx_body/` md |

源目录默认在 `--root /Users/x/Desktop/projects`。仓库自带打包语料（30 MB）：

```bash
unzip -q corpus/corpus-2026-12.zip     # 解出 corpus/{links,tmp_body}
node scripts/project/rebuild.mjs --skip-corpus   # 直接用已解压的语料重印
```

## 常用命令

```bash
ZH=scripts/zhihu-archive/bin/zh.mjs JOB=scripts/project/job.json

JOB=$JOB node $ZH status                     # 一眼看进度
JOB=$JOB node $ZH classify                   # 只审计不落盘（看分布与兜底率）
JOB=$JOB node $ZH classify --explain "标题"  # 这条为什么进了这一卷
JOB=$JOB node $ZH build --only "数学"        # 只重印一册
JOB=$JOB node $ZH verify                     # 断言式验收（任一不满足即非零退出）
```

## 两个自检门（不需要浏览器、不需要网络）

```bash
node scripts/zhihu-archive/.agents/skills/zhihu-archive/scripts/validate-skill.mjs   # skill 规范
node scripts/zhihu-archive/.agents/skills/zhihu-archive/scripts/self-test.mjs        # 8 个夹具，证明 verify 会失败
```

`self-test` 里有两条 `contentMode:"html"` 的夹具——那条分支曾经一个门都没有，
一个 TDZ 引用错误让它一进去就崩，而自检全绿。
