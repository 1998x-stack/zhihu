---
name: zhihu-archive
description: Use when archiving 知乎 content on macOS with a logged-in Chrome — an account, a 专栏, or the home feed filtered by 赞同 count — into Markdown plus 分卷 and print-ready PDFs with real images; also when an existing zh.mjs run fails at preflight or verify, or when a mixed-domain corpus needs classification rules. Not for other sites' CDP or AppleScript automation.
---

# Archive Zhihu Content Into Classified PDFs

Turn "get everything from this Zhihu source" into a verified, illustrated PDF set. One CLI does the work; you run the right command, respect the invariants, and refuse to call it done before `verify` exits zero.

## Kit location

```
# Kit root = the directory that holds bin/zh.mjs. In this repo: scripts/zhihu-archive
ZH_KIT="$(cd "$(dirname "$SKILL_MD")/../../.." && pwd)"
node "$ZH_KIT/bin/zh.mjs" <command>
```

The path is relative to **this skill**, not to a machine: the skill sits at
`.agents/skills/zhihu-archive/SKILL.md` inside the kit directory, so `../../..` always resolves to the kit root.
`scripts/validate-skill.mjs` asserts that this resolution really finds `bin/zh.mjs` —
if the kit moves, that check fails instead of the docs going silently stale.

A *project* is any directory holding one `job.json` (`root` defaults to `.`); run every command from it.

Skill-relative docs: [contracts](references/contracts.md), [throttling](references/throttling.md), [classification](references/classification.md), [troubleshooting](references/troubleshooting.md), [pdf-rendering](references/pdf-rendering.md). Kit docs, written as absolute paths because this skill is often symlinked: [runbook](/Users/x/Desktop/projects/zhihu-archive-playbook/README.md), [why each rule exists](/Users/x/Desktop/projects/zhihu-archive-playbook/IMPROVEMENTS.md).

**Do not use** for WeChat albums or any non-Zhihu source: the kit has no WeChat adapter (`templates/*.mjs` are v1 *Zhihu* scripts). Not for one-off page reads, and never when touching the user's browser session is forbidden.

## Fast path

```bash
cp "$ZH_KIT/templates/job.example.json" job.json    # write the config once
node "$ZH_KIT/bin/zh.mjs" preflight                 # channel + login + next step
node "$ZH_KIT/bin/zh.mjs" all                       # links → content → classify → build → verify
```

`job.json` decides the source:

- `column` — needs `/items`, not `/articles`, or answer-type entries vanish.
- `member` — needs **both** listings: `/answers` with the hex id and `/articles` with the `url_token`; the hex id alone 404s on `/articles` and silently yields nothing.
- `feed` — home feed; needs `threshold` (vote floor).

`limit` keeps the top items by vote for **every** source. `column`/`member` report a total; when pagination never reaches `is_end`, `links/enumerate_meta.json` records `truncated: true` and `verify` fails. Feeds expose no total and are marked `sampled: true` — call them samples in the report.

Every step is idempotent and resumable:

| command | writes | notes |
| --- | --- | --- |
| `links` | `links/articles.json` | rewrites from scratch |
| `content` | `tmp_body/<id>.json` | resumes from `links/progress.json`; `contentMode:"html"` bypasses API throttling and recovers 赞同数 |
| `classify` | nothing unless `--write` | audit only |
| `build` | `pdf/*.pdf` | deletes each target PDF before printing |
| `votes` | `links/articles.json` (+ `tmp_body` 副本) | backfills 赞同 counts; `--sync` is offline-only |
| `urls` | `links/articles.json`, `links/series.json` | offline repair of `/api/v4/` original links; run `build` after |
| `build --only <name>` | `pdf/<卷>.pdf` | reprint a single volume (sample checks, single-volume fixes) |
| `docs` | `README.md`, `index.csv` | `all` calls it |
| `verify` | nothing | sets its own exit code |
| `status` | nothing | answer "how is it going" from this, never from memory |

Do not re-implement a step; if a step is wrong, fix the kit and say so.

## Image mode is a per-project switch

`job.json.images` decides what a Markdown image becomes in the PDF:

| value | rendering | when |
| --- | --- | --- |
| `embed` (default) | real `<img class="artimg">`, printed from the live CDN | small archives, image-heavy subjects |
| `links` | no image at all: `图 N + the original URL` block (`class="imgref"`) | large text-first books, offline/distributed builds |

`verify` follows the same switch: in `links` mode it compares the **image references in the
bodies** against the **`imgref` blocks in the volume HTML** (two-sided), and stops demanding
embedded PDF image objects. `NO_IMG_OK=1` still exists but only as a blunt override — prefer
`images` in `job.json`.

Known limit: if every image in the corpus carries the literal alt `image` (lost at scrape time), the caption can only be
`图 N` + URL. Do not promise real captions for a frozen corpus; that needs a re-scrape.

## Invariants you must not break

1. **Do not launch, quit, or restart the browser.** `preflight` only activates the existing window. If any output suggests quitting Chrome, treat it as a kit bug.
2. **Do not try to inherit cookies.** macOS TCC denies the Chrome profile and Chrome 136+ blocks remote debugging on the default profile. Use the AppleScript channel that reuses the live window.
3. **Address a tab by index**, never "the active tab".
4. **Never bare-poll asynchronous JS**, and **reset the result global before starting the work** — otherwise you read the previous round's value and loop forever. Return **one item per call**: a ~100 KB return corrupts the payload (6 answers at once killed a run that had survived 48).
5. **Parse the DOM for feed items.** Requests come from a Service Worker, so patching `fetch`/`XHR` captures nothing.
6. **Assert visibility only where scrolling runs.** Hidden tabs throttle lazy loading; capture does not need a foreground window.
7. **Images are real or absent.** Emit real `<img>`, rewrite to `_720w` keeping any `?query`, and de-duplicate an image served as both `_r` and `_720w`.
8. **Delete the target PDF before printing**, and print with a real Chrome user agent.
9. **Count pages by parsing `/Count`**, never `mdls` — unindexed paths such as `/tmp` return `(null)`.
10. **Long steps emit a heartbeat** at least every 4 seconds. Silence is a defect.
11. **Budget the rate, rotate the channel.** The JSON API and the HTML pages are throttled independently: each takes a short burst (~130 API calls, ~37 page loads here) then answers `403 code 10003` on everything until it cools. Pace with `contentGap` 2500–4000 ms plus a rest every 20–25 items, switch channel instead of retrying, and never "fix" a 403 by re-logging in. A 281-item archive is a 15–25 minute job — say so before starting. See [throttling](references/throttling.md).

No usable channel? Open `https://www.zhihu.com/`, confirm login, enable `View → Developer → ☑ Allow JavaScript from Apple Events`, re-run `preflight`.

## Classify before you build

Three tiers per volume: `must` (+10, decisive), `boost` (+1 each), `deny` (disqualifying). Ties resolve by longer matched keyword, then earlier position in the title, then volume order.

`deny` matches the **title only** and is **inert on the last volume**, because the fallback is consulted only when nothing else scores. Guard specific volumes with it; never rely on it in the fallback.

```bash
node "$ZH_KIT/bin/zh.mjs" classify                    # distribution + fallback share + ties
node "$ZH_KIT/bin/zh.mjs" classify --explain "<标题>" # per-volume score and matched terms
node "$ZH_KIT/bin/zh.mjs" classify --write            # only under 10% fallback
```

A mixed corpus routinely leaves 80%+ in the fallback until `must` covers the domain's load-bearing terms. Method and worked fixes: [classification](references/classification.md).

## Verify, then report

`verify` exits non-zero on duplicate ids, missing bodies, a truncated enumeration, duplicated or orphaned volume membership, a PDF older than its sources, a table of contents whose anchor count differs from its volume's article count, or a missing `README.md`/`index.csv`. Images are checked **two-sided**: rendered count must fall between the volume's distinct images and its total image references, so both lost images and invented ones fail. `00-系列总览` is exempt; `NO_IMG_OK=1` waives the image rule.

Report only what the artifacts prove: page counts, image objects, 赞同 range, coverage ratios, misrouted items. State the limits: 赞同 above ten thousand is rounded by the page, feed archives are samples, 赞同 counts are missing for items fetched through the list endpoint, and there is no WeChat adapter.

## Prove the gate, don't assume it

```bash
node "$ZH_KIT/.agents/skills/zhihu-archive/scripts/self-test.mjs"    # 6 fixtures, no Chrome needed
node "$ZH_KIT/.agents/skills/zhihu-archive/scripts/validate-skill.mjs"
```

The self-test asserts `verify` **fails** for a missing body, a truncated enumeration, a missing deliverable and an image-less volume (and passes under `NO_IMG_OK=1`). A gate nobody has seen fail is not a gate.

## When something breaks

Diagnose with `preflight` and `status` first; the symptom-to-cause table lives in [troubleshooting](references/troubleshooting.md).
