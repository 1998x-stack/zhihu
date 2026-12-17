# Measured platform contracts

Every rule below was observed on macOS with Chrome 159 and recorded with a command. Re-measure before assuming a value changed; do not "improve" a rule without new evidence.

## Formula images require the session — render them as text

`https://www.zhihu.com/equation?tex=…` (Zhihu's inline math) returns **403 without cookies**, measured both by `curl` and in the print browser. The print step uses its own `--user-data-dir`, so it has no session: every formula image silently fails to load and the PDF loses the math while still "having images" from the template.

Consequence: treat equation URLs as **content, not assets**. Decode the `tex` parameter and emit it as inline monospace text (`<code class="eq">`). Outcome on a 281-answer technical corpus: 4226 formulas preserved, 4 real photos still embedded, zero network dependency at print time.

Verification rule that follows: expected images must exclude `/equation` URLs, and in `embed` mode the PDF's `/Image` object count must be ≥1 when the volume has photos; in `links` mode the PDF must carry **zero** image objects while every body image reference appears as one `imgref` block (verified two-sidedly).

## Answer list burst limit and the HTML fallback

Measured on a 281-answer member archive:

- The v4 API tolerates roughly **150 answer calls** in a burst, then returns **403 `code: 10003` "请求参数异常"** for every endpoint, including the member list. A single HTML page fetch still returns **200**.
- The answer page embeds everything in `<script id="js-initialData">`: `entities.answers[id].content`, `.voteupCount`, `.createdTime`, and the question title. Parse it with `indexOf` slicing — a regex through AppleScript quoting mangles easily.
- `/members/<id>/answers` does **not** return `voteup_count` even with `include=voteup_count`; the HTML path does. Use `contentMode: "html"` when you need votes or when the API is blocked.
- The list endpoint's `paging.totals` counts **raw page entries**, not unique answers: 284 reported versus 281 unique (3 pages revisited items as offsets shifted). Deduplicate by id and judge truncation by whether pagination reached `is_end`.

## Remote debugging is unavailable on the default profile

`ps` shows `--remote-debugging-port=9222` in Chrome's argv, yet nothing listens:

```bash
curl -s --max-time 2 http://127.0.0.1:9222/json/version   # → connection failed
lsof -nP -iTCP:9222 -sTCP:LISTEN                          # → empty
```

Chrome 136+ refuses remote debugging unless the instance uses a non-default `--user-data-dir`. With `--user-data-dir=/tmp/zhwork` the port opens within ~1 second. That implies a fresh profile and therefore a fresh login, which is why the kit prefers AppleScript.

## The Chrome profile is unreadable to other processes

```bash
cat ~/Library/Application\ Support/Google/Chrome/DevToolsActivePort   # Operation not permitted
cp ~/Library/.../Default/Cookies /tmp/                                # Operation not permitted
```

macOS TCC blocks it. No amount of retrying, escalating, or `sudo`-free scripting changes this; the correct conclusion is: reuse the live window, never copy state.

## Chrome ignores debugging flags while an instance is running

Launching with new flags prints `Opening in existing browser session` and drops them. Any launch-based approach also risks resurrecting a browser the user deliberately closed, so the kit never launches Chrome.

## AppleScript is the usable channel

Prerequisite is a one-time menu toggle, `View → Developer → Allow JavaScript from Apple Events`. When it is off, `execute javascript` fails with error 12; when it is on, `execute javascript "1+1"` returns `2`.

```bash
osascript -e 'on run argv' -e 'set n to (item 1 of argv) as integer' -e 'set js to item 2 of argv' \
  -e 'tell application "Google Chrome" to return execute tab n of front window javascript js' \
  -e 'end run' 5 'document.title'
```

Two properties matter: `execute javascript` returns synchronously (a Promise is not awaited, it stringifies to `[object Promise]` or `{}`), and the tab must be addressed by index because "active tab" is whatever the user is reading.

## Hidden tabs are throttled

With the target tab inactive, a scroll loop ran 155 rounds and captured **zero** feed items. `document.visibilityState` reports `hidden` both when another tab is active and when the window is occluded. Lazy loading needs a foreground tab; `fetch` does not.

## Feed traffic bypasses fetch/XHR patching

Patching `window.fetch` and `XMLHttpRequest.prototype` in the feed page captured zero `/api/v4/` responses — the page's requests are issued from its Service Worker. Read the rendered DOM instead: `.ContentItem`, `.ContentItem-title a`, `.AuthorInfo-name`, and the vote text inside the card.

Vote text formats: `赞同 1754`, `赞同 1,234`, `赞同 1.2 万`.

```js
const num = (txt) => {
  const m = String(txt).replace(/\s+/g, '').match(/赞同([0-9.,]+)(万)?/)
  if (!m) return 0
  const v = parseFloat(m[1].replace(/,/g, ''))
  return Math.round(m[2] ? v * 10000 : v)
}
```

Values above ten thousand are rounded by the page, so treat them as magnitude-accurate.

## Answer bodies come from an API; article bodies require navigation

```bash
# answer: JSON, no navigation, batchable
GET https://www.zhihu.com/api/v4/answers/<id>?include=content
# article: navigate the tab, then read the container
https://zhuanlan.zhihu.com/p/<id>   → .Post-RichTextContainer (fallback .RichText)
```

`/api/v4/columns/<id>/articles` omits answer-type entries. `/api/v4/columns/<id>/items` returns them: one measured column reported 72 totals → 71 unique (54 answers + 17 articles). Enumerating with `articles` silently loses three quarters of a column.

## Page counts must not depend on Spotlight

```bash
mdls -raw -name kMDItemNumberOfPages /tmp/x.pdf      # (null), still (null) after 3s
grep -a '/Count ' /path/file.pdf                     # → 8, 8, 17 (page tree root last)
```

`/tmp` is outside the index, so `mdls` never resolves there while succeeding under `~/Desktop`. Parse `/Count` and take the maximum; fall back to counting `/Type /Page` only when object streams hide it, and label the number as estimated.

## A member's content lives behind two different endpoints

Measured on one account:

| request | result |
| --- | --- |
| `/api/v4/members/<hex-id>/answers?limit=5` | 200, `paging.totals = 256` |
| `/api/v4/members/<hex-id>/articles?limit=5` | **404** `ResourceNotFoundException` |
| `/api/v4/members/<url_token>/articles?limit=5` | 200, `paging.totals = 24` |

So a member archive must resolve `url_token` from the hex id (`/api/v4/members/<id>?include=name,url_token`) and then merge both listings. Querying only `/articles` returns zero items in about one second and looks like "this person posts nothing" — the same failure shape as the column `/items` trap.

## Make source branches explicit

A total of 0 items from a plausible endpoint is a bug signal, not an empty archive. Consequence adopted in the CLI: every supported `source` has its own explicit branch and an unknown value throws `未知 source` instead of silently falling through to the last branch. Silent fallback would have made a future `weixin` source quietly enumerate member content.
