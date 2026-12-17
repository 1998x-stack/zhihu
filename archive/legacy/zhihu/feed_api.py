# Phase 1c: walk the zhihu.com recommendation feed via its own paginated API
# (the same feed the page would render, fetched as "scroll pages").
# Runs through the browser-harness CLI (helpers pre-imported).
import json, re, time, os

WORK = "/Users/x/Desktop/projects/zhihu/_work"
OUT = WORK + "/feed_items.jsonl"
ONES = WORK + "/items_1w.jsonl"
STATE = WORK + "/state.json"

TARGET_ONES = 120
MAX_PAGES = 700
PAGE_GAP = 0.35   # gentle pacing between feed pages

def log(msg):
    print(msg, flush=True)

try:
    tabs = list_tabs(include_chrome=False)
    zh = None
    for t in tabs:
        if 'zhihu.com' in (t.get('url') or ''):
            zh = t
            break
    if zh:
        switch_tab(zh['targetId'])
except Exception as e:
    log("tab warn: " + repr(e))

FETCH_PAGE = r"""
(async (u) => {
  const r = await fetch(u, {credentials:'include', headers:{'x-requested-with':'fetch'}});
  if (r.status !== 200) return JSON.stringify({ok:false, status:r.status});
  let j; try { j = await r.json(); } catch (e) { return JSON.stringify({ok:false, status:r.status}); }
  if (!j || !j.data) return JSON.stringify({ok:false, status:r.status});
  const rows = [];
  (j.data||[]).forEach(it => {
    const t = it.target || {};
    const ty = t.type || it.type || 'empty';
    const q = t.question || {};
    const row = {verb: ty, type: ty, votes: 0, title: '', author: '', url: '', qid: q.id || '', aid: t.id || ''};
    if (ty === 'answer') {
      row.qid = q.id || ''; row.aid = t.id || '';
      row.votes = t.voteup_count || 0;
      row.title = q.title || t.title || '';
      row.author = (t.author && t.author.name) || '';
      row.url = 'https://www.zhihu.com/question/' + row.qid + '/answer/' + row.aid;
    } else if (ty === 'article') {
      row.aid = t.id || '';
      row.votes = t.voteup_count || 0;
      row.title = t.title || '';
      row.author = (t.author && t.author.name) || '';
      row.url = 'https://zhuanlan.zhihu.com/p/' + row.aid;
    } else if (ty === 'pin') {
      row.aid = t.id || '';
      row.votes = t.like_count || 0;
      row.title = (t.content || t.excerpt || '').slice(0, 60);
      row.author = (t.author && t.author.name) || '';
      row.url = 'https://www.zhihu.com/pin/' + row.aid;
    } else if (ty === 'zvideo') {
      row.aid = t.id || '';
      row.title = (t.title || t.excerpt || '').slice(0, 60);
      row.author = (t.author && t.author.name) || '';
      row.url = 'https://www.zhihu.com/zvideo/' + row.aid;
    } else if (ty === 'question') {
      row.qid = t.id || '';
      row.title = t.title || '';
      row.url = 'https://www.zhihu.com/question/' + row.qid;
    }
    if (!row.title && t.excerpt) row.title = t.excerpt.slice(0, 80);
    if (row.aid || row.qid || row.url) rows.push(row);
  });
  return JSON.stringify({ok:true, rows, paging:j.paging});
})
"""

def key_of_type(row):
    if row['type'] == 'answer' and row['aid']:
        return 'answer:' + row['aid']
    if row['type'] == 'article' and row['aid']:
        return 'post:' + row['aid']
    if row['type'] == 'pin' and row['aid']:
        return 'pin:' + row['aid']
    if row['type'] == 'zvideo' and row['aid']:
        return 'zvideo:' + row['aid']
    if row['type'] == 'question' and row['qid']:
        return 'question:' + row['qid']
    return None

# --- state ---
onesw = {}
seen = set()
if os.path.exists(OUT):
    with open(OUT, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except Exception:
                continue
            seen.add(rec.get('key', ''))
            if rec.get('likes', 0) >= 10000 and rec.get('key') not in onesw:
                onesw[rec['key']] = rec
log(f"seeds from previous phases: ones={len(onesw)} seen={len(seen)}")

def save_ones():
    tmp = ONES + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        for rec in onesw.values():
            f.write(json.dumps(rec, ensure_ascii=False) + '\n')
    os.replace(tmp, ONES)
    with open(STATE, 'w', encoding='utf-8') as f:
        json.dump({'ones': len(onesw), 'seen': len(seen), 'updated': time.time()}, f)

def process_rows(rows):
    new_recs = []
    added_ones = 0
    for row in rows:
        k = key_of_type(row)
        if not k or k in seen:
            continue
        seen.add(k)
        # skip videos for content saving but track
        rec = {'key': k, 'url': row['url'], 'title': row['title'], 'author': row['author'],
               'likeText': str(row['votes']), 'likes': int(row['votes'] or 0), 't': round(time.time()),
               'type': row['type'], 'qid': row['qid'], 'origin': 'feed_api'}
        new_recs.append(rec)
        if k in onesw:
            continue
        if int(row['votes'] or 0) >= 10000:
            onesw[k] = rec
            added_ones += 1
    if new_recs:
        with open(OUT, 'a', encoding='utf-8') as f:
            for r in new_recs:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
    return added_ones

url = 'https://www.zhihu.com/api/v3/feed/topstory/recommend?limit=20&desktop=true&isWidget=false'
t0 = time.time()
total_rows = 0
pages = 0
done = False
while pages < MAX_PAGES:
    pages += 1
    if len(onesw) >= TARGET_ONES:
        log("target reached " + str(len(onesw)))
        break
    try:
        s = js("(" + FETCH_PAGE + ")(" + json.dumps(url) + ")")
        res = json.loads(s)
    except Exception as e:
        log(f"fetch err pg{pages}: {repr(e)[:120]}")
        time.sleep(2.0)
        continue
    if not res.get('ok'):
        log(f"api not ok pg{pages}: {res.get('status')}")
        break
    rows = res.get('rows') or []
    total_rows += len(rows)
    added = process_rows(rows)
    paging = res.get('paging') or {}
    url = paging.get('next') or ''
    if paging.get('is_end') or not url:
        log("feed ended")
        break
    if pages % 10 == 0:
        log(f"[t={int(time.time()-t0)}s page={pages}] rows_total={total_rows} seen={len(seen)} ones={len(onesw)} added_this_page={added}")
        save_ones()
    time.sleep(PAGE_GAP)

save_ones()
log(f"FEEDAPI DONE pages={pages} rows_total={total_rows} seen={len(seen)} ones={len(onesw)} elapsed={int(time.time()-t0)}s")