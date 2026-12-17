# Throttling, Payload Budgets, and Channel Rotation

Everything here was measured while archiving 281 answers from one member (`/people/soulflare-63/answers`) on macOS + logged-in Chrome over the AppleScript channel. Numbers are observed, not documented by Zhihu.

## 1. Two independent rate buckets

Zhihu throttles the JSON API and the server-rendered pages **separately**. When one is blocked the other still answers — that is the whole basis of channel rotation.

| Observation | Result |
| --- | --- |
| 133 per-item `GET /api/v4/answers/<id>?include=content` calls in a burst | then **every** v4 endpoint returned `403 {"error":{"code":10003,"message":"请求参数异常，请升级客户端后重试"}}` — including the pure-pagination member list |
| Immediately after that API block | `GET /answer/<id>` (HTML) still returned **200** |
| 37 HTML fetches in a burst | HTML flipped to **403** |
| Immediately after that HTML block | the v4 API answered **200** again |
| After enough of both | both 403 — an IP-level cooldown that only passes with silence |

Two consequences:

1. `403 code 10003` is **not** an auth failure. Re-logging in, copying cookies, or relaunching the browser cannot fix it and destroys the user's session.
2. Rotation buys time but not throughput. Real progress needs pacing plus rests.

## 2. Working pace

| Knob | Meaning | Value that survived a 281-item run |
| --- | --- | --- |
| `contentGap` | sleep between items | **2500–4000 ms** |
| `contentRestEvery` / `contentRestMs` | forced rest | **20–25 items / 60–90 s** |
| per-item latency | one AppleScript round trip | **≈640 ms** when healthy |
| realised throughput | 37 items in 180 s with gap 2800 ms | **≈4.9 s per item** end to end |
| abort rule | consecutive 403s | **3** → stop the run, cool down, resume |
| cooldown after a block | silence before retrying | **8–10 min**, then probe once |

A 281-item archive is therefore a 15–25 minute job, not a 3-minute one. Plan for it: run it as a managed background job, read `status`, and never let a silent process stand in for progress.

### Fail fast, do not grind

Retrying each blocked item individually is the worst possible response: a 6-step retry ladder (15/30/45/60/60/60 s) means **~4.5 minutes per item**, so 56 blocked items would burn four hours and keep the cooldown alive. `content` therefore counts **consecutive** 403s and aborts the whole run at three, printing the remaining count and telling you to cool down or switch channel. Aborting is recoverable — `links/progress.json` resumes — while grinding is not.

## 3. Payload budget of the AppleScript channel

`execute javascript` returns a string through AppleScript. Returning several full bodies at once corrupts the payload: a batch of 6 answers (~100 KB) crashed the run with `(batch || []).find is not a function`, while the previous 9 batches (48 items) were fine.

Rules that hold up:

1. **One item per return.** 640 ms each is the price of reliability.
2. Bulk prefetch by leaving bodies **in the page** (`window.__c[id] = {…}`) and reading them back one by one is **not reliable here**: in testing the page-side promise never populated the cache, so `content` prints "页面缓存丢失" and falls back. `bulkContent` is therefore off by default — treat it as an experiment, not a shortcut.
3. Cap what you keep: `content.slice(0, 900000)`.
4. **Reset markers before starting async page work.** `window.__meta = null` must be the first statement, or the poll reads the previous page's stale `{n, end}` and concludes the new page already arrived. This produced a phantom "页面缓存丢失" loop until it was fixed.

## 4. Where the vote counts actually live

| Endpoint | Has `content` | Has `voteup_count` |
| --- | --- | --- |
| `/api/v4/answers/<id>?include=content` | yes | **yes** |
| `/answer/<id>` → `js-initialData` | yes | **yes** |
| `/api/v4/members/<id>/answers` (list, even with `include=voteup_count`) | with `include=content` | **no** — returns nothing for this field |

So the list endpoint is fine for enumeration and useless for votes; per-item fetches or the HTML path are needed when the PDF should show 赞同 counts.

The HTML path parses like this — note `indexOf` slicing instead of a regex, because a regex has to survive three quoting layers (shell → AppleScript → page) and silently breaks:

```js
var i = t.indexOf('id="js-initialData"')
var a1 = t.indexOf('>', i) + 1
var a2 = t.indexOf('</script>', a1)
var j = JSON.parse(t.slice(a1, a2))
var answers = j.initialState.entities.answers
var a = answers[Object.keys(answers)[0]]
// a.content, a.voteupCount, a.createdTime; question title from initialState.entities.questions[a.question.id]
```

## 5. Enumeration completeness

`paging.totals` counts **raw entries**, not unique items: 284 reported for 281 unique answers, because offset paging revisits items when the list shifts. Judge completeness by whether pagination reached `paging.is_end`, and record the difference as `duplicates` rather than as a truncation failure.

## 6. Decision table

| Symptom | Do this | Never do this |
| --- | --- | --- |
| `403 code 10003` on every v4 endpoint | switch to the HTML path, or go silent 8–10 min and probe once | re-login, copy cookies, relaunch Chrome |
| HTML 403 but API 200 | switch back to the API | assume the archive is broken |
| Both 403 | stop issuing requests; wait; resume from `links/progress.json` | hammer with retries and burn the cooldown |
| Single call returns a corrupted/partial payload | drop to one item per call | retry the same oversized call |
| `verify` complains the archive is short | check `duplicates` before `truncated` | raise `limit` blindly |
