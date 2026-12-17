# Designing classification rules for a mixed-domain corpus

A rule set written for one account's narrow topic collapses on a home feed. Measured on 100 feed items: keyword-list-plus-order produced **82%** in the fallback bucket and three misroutes. Adding `must` tiers on load-bearing terms and replacing order-based resolution with weighted scoring produced **2%** and zero known misroutes.

## Model

Each volume carries three pattern lists:

| tier | weight | use for |
| --- | --- | --- |
| `must` | +10 | domain-defining terms that should win regardless of other mentions |
| `boost` | +1 | supporting vocabulary; several hits may accumulate |
| `deny` | disqualifying | terms proving an item belongs elsewhere |

Resolution: highest score wins; ties prefer the **longer** matched keyword, then the keyword appearing **earlier** in the title, then volume order (surfaced as a tie warning). Longer-first encodes specificity; earlier-first approximates the title's subject.

## Why order alone fails

| title | order-based verdict | correct verdict | mechanism |
| --- | --- | --- | --- |
| 美国的 BBQ 和中国的烧烤有什么本质区别？ | military (matched 美国) | lifestyle | `must: 烧烤\|BBQ` = 10 beats `美国` = 1 |
| 梁杰财在纽约遇袭身亡，…刘亦菲相继捐款 | entertainment (matched 刘亦菲) | governance | `must: 遇袭\|身亡` = 10 beats `刘亦菲` = 1 |
| 如何评价漫画《租借女友》？ | relationships (matched 女友) | entertainment | `must: 漫画` = 10 beats `女友` = 1 |
| 为什么有男人三十好几了还在沉迷游戏的快乐？ | gaming | relationships | both score 1 → earlier-in-title ("男人" precedes "游戏") |

The first three are fixed by `must`; the fourth only by a principled tie-break. A blanket `must: 《…》` would misroute "如何评价文章《我被英国拒之门外》" into entertainment — refine `must` to title genre words, not punctuation shapes.

## Tuning loop

1. `classify` — read only the distribution and the fallback share.
2. Fallback ≥ 10%: print the unmatched titles, group them by real subject, add the missing vocabulary as `boost`, and promote the one or two terms that define each group into `must`.
3. Watch the tie list: a persistent tie means the two volumes need a distinguishing term, not a reorder.
4. `--explain "<title>"` on every suspicious item — never guess why it landed.
5. `--write` only when the fallback share is under 10% and the samples look right.

## Calibration targets from real runs

| corpus | volumes | fallback | note |
| --- | --- | --- | --- |
| 100 mixed feed items | 12 | 2% | needed feed-specific vocabulary (军/时政/消费/文娱/情感) |
| 6-item smoke test | 3 | 100% | expected: a toy rule set; do not "fix" it by widening rules |
| 5-item column slice | 1 | 100% | single-volume config; fallback share is not meaningful there |

Expect the fallback bucket to be empty of real content, not empty of *importance*: a legitimate "其他" volume is fine, but it must not absorb content that belongs somewhere.

## Rule hygiene

- Prefer 3–6 decisive `must` terms per volume over 20 vague `boost` terms.
- Keep `deny` for genuine ambiguity (a term pulled by two domains), not as a second `must`.
- `deny` semantics are pinned by a fixture in `scripts/self-test.mjs`: it matches the **title only**, and it is **inert on the last volume** (the fallback is consulted only when nothing else scores). Guard specific volumes; never rely on a guard in the fallback.
- Recheck after renaming a volume: pattern lists never migrate themselves.
- Keep the fallback volume last in `volumes`; the implementation treats the final entry as the fallback.
