# Troubleshooting: symptom → cause → action

Diagnose with `node <kit>/bin/zh.mjs preflight` and `node <kit>/bin/zh.mjs status` before editing code. Each row below was hit during a real run.

| symptom | real cause | action |
| --- | --- | --- |
| Debug port in `ps` but nothing listening | Chrome 136+ disables remote debugging on the default profile | Use the AppleScript channel, or a separate `--user-data-dir` (fresh login) |
| `execute javascript` returns nothing / error 12 | `View → Developer → Allow JavaScript from Apple Events` is off | `preflight` turns it on via AXPress and re-verifies |
| JS effects appear in the wrong page | JS executed against the active tab | Address the tab by index; resolve the index from the tab list each call |
| Scrolling for minutes, zero items captured | hidden tab throttling, or Service Worker traffic invisible to fetch patching | Foreground the tab for scrolling; read the DOM instead of intercepting requests |
| `document.visibilityState` = `hidden` | another tab is active, or the window is occluded | blocks only scroll-driven loading; API content capture still works |
| ~30 s per article | one poll round-trip per item | batch 5 items per `Promise.all` round with a single poll |
| Fallback bucket > 10% | rules written for a narrow topic | `classify --explain` on the offenders, then add `must` terms |
| Wrong bucket for a title with a famous name | entity mention outweighing the item's subject | add a `must` tier for the subject, or `deny` the entity in the wrong volume |
| Page count `(null)` | path not indexed by Spotlight (`/tmp` always) | parse `/Count` in the PDF |
| PDF weighs tens of MB per volume | duplicate images (`_r` + `_720w`) and unrewritten full-size URLs | dedupe by basename key, rewrite to `_720w` keeping `?query` |
| Print succeeds but PDF is stale | an old file satisfied an existence check | delete the target PDF before printing |
| CDN returns 567 or the print hangs | headless request rejected | send a real Chrome user agent, use a distinct `--user-data-dir` |
| Column enumeration misses most entries | used `/articles`, which omits answers | use `/items` |
| Chrome reopened after the user closed it | a launch command ran while no instance existed | never launch; activate only |
| `links` returns 0 items from a plausible endpoint | wrong endpoint or id form (a member hex id 404s on `/articles`) | resolve the id form and merge listings; 0 items is a bug signal, not an empty archive |
| Every v4 API call suddenly returns `403 code 10003` | burst limit (~150 answer calls), not a login problem | switch `contentMode` to `"html"`, or wait a few minutes; never re-login |
| Every answer reports 0 赞同 after a backfill | endpoint called without `include=voteup_count`; the field is simply absent, and `|| 0` turned absence into data | treat a missing field as failure and fall back to the HTML path — never coerce to 0 |
| List API returns no vote counts | `/members/<id>/answers` omits `voteup_count` | use `contentMode: "html"`, which reads it from the answer page |
| `totals` exceeds unique answers | `paging.totals` counts raw entries; offsets revisit items | dedupe by id; truncation is "did pagination reach `is_end`" |
| `content` exits with code 6 | three consecutive 403s — fail-fast abort, not a crash | wait 8–10 min, or switch `contentMode`, then re-run; progress is kept |
| `content` logs "页面缓存丢失" | `bulkContent: true` — page-side prefetch did not populate | leave `bulkContent` off; per-item fetches are the reliable path |
| `content` dies with `Cannot access 'blockedRun' before initialization` | old kit: the 403 counters were declared after the `contentMode:"html"` branch (function-level TDZ) | update the kit; the html path now has two `self-test` fixtures |
| A PDF's original links open to 403 | `source: member/column` used the API endpoint as the article URL | `zh urls` (offline), then `build`; `verify` now fails on any `/api/v4/` link |
| `verify` says 图片丢失 although the images are present | the volume is stale, not image-less — one message used to cover both | rebuild; the message now separates 已过期 from 图片丢失 |
| `verify` passes right after `zh urls` / `classify --write` | old freshness check only compared `tmp_body` | update the kit; manifests count as sources (60 s tolerance still applies) |
| HTML still shows `class="artimg"` although `images: "links"` | the mode was not passed to the renderer (build → buildSeries → mdToHtml) | update the kit; links-mode verify counts `imgref` |
| Captions read only `图 N` | every corpus image carries the literal alt `image` — alt text was lost at scrape time | expected for frozen corpora; real captions need a re-scrape |
| `build` reprints every volume although only one changed | no per-volume switch | `zh build --only<卷名子串>` |
| Archive holds fewer items than the source | `limit` truncated the top-N by votes | `links/enumerate_meta.json` shows `truncated: true`; raise `limit` and re-run `links` |
| `verify` prints a failure line but the shell still exits 0 | old kit whose `verify` did not set its own exit code | update the kit; `verify` must exit non-zero |

## Recovery rules

- Re-run the command rather than patching data by hand: `content` resumes from `links/progress.json`, `links` rewrites `articles.json`.
- A failed `content` run leaves finished items on disk; the next run fetches only the missing ones.
- After changing `job.json` volumes, re-run `classify --write` and then `build`; PDFs embed the previous classification otherwise.
- If `verify` fails on freshness, the sources changed after the PDFs were built: rebuild instead of touching timestamps.
