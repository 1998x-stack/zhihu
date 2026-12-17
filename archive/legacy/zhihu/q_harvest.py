# Phase 1b: expand the 1w+ pool by visiting each viral question surfaced by the
# recommendation feed and harvesting its OTHER 1w+ answers (from the question page DOM).
# Runs through the browser-harness CLI (helpers pre-imported).
import json, re, time, os

WORK = "/Users/x/Desktop/projects/zhihu/_work"
OUT = WORK + "/feed_items.jsonl"
ONES = WORK + "/items_1w.jsonl"
QPROG = WORK + "/q_harvest_progress.jsonl"
STATE = WORK + "/state.json"

TARGET_ONES = 120
QPTA = 1.0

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

EXTRACT_QS = r"""
(() => {
  const out = [];
  const cards = document.querySelectorAll('.ContentItem.AnswerItem');
  const seen = {};
  for (const c of cards) {
    const a = c.querySelector('a[href*="/answer/"]');
    if (!a) continue;
    const href = a.getAttribute('href') || '';
    let url; try { url = new URL(href, location.href).href; } catch (e) { continue; }
    const m = url.match(/\/answer\/([0-9]+)/);
    if (!m) continue;
    const aid = m[1];
    if (seen[aid]) continue; seen[aid] = 1;
    let vb = c.querySelector('.VoteButton');
    let likeText = vb ? (vb.textContent||'').replace(/[\s\u200b\u200e\u200f]/g,'').replace(/^赞同/,'') : '';
    let titleEl = c.querySelector('.ContentItem-title, h2');
    let title = titleEl ? (titleEl.textContent||'').trim() : (c.querySelector('.RichContent')?.textContent||'').trim().slice(0,80);
    const aut = c.querySelector('.AuthorInfo-name');
    const author = aut ? (aut.textContent||'').trim() : '';
    out.push({aid, url, likeText, title, author});
  }
  return JSON.stringify(out);
})()
"""

def parse_like(t):
    t = (t or '').strip()
    if not t:
        return 0
    m = re.match(r'^([\d][\d.,]*)\s*([万kKwW]?)$', t)
    if not m:
        return 0
    num = float(m.group(1).replace(',', ''))
    u = m.group(2)
    if u in ('万', 'w', 'W'):
        num *= 10000
    elif u in ('k', 'K'):
        num *= 1000
    return int(num)

onesw = {}
if os.path.exists(ONES):
    with open(ONES, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
                onesw[rec['key']] = rec
            except Exception:
                pass
log(f"ones before expansion: {len(onesw)}")

done_qids = set()
if os.path.exists(QPROG):
    with open(QPROG, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    done_qids.add(json.loads(line)['qid'])
                except Exception:
                    pass

def key_of(aid):
    return 'answer:' + str(aid)

def save_ones():
    tmp = ONES + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        for rec in onesw.values():
            f.write(json.dumps(rec, ensure_ascii=False) + '\n')
    os.replace(tmp, ONES)

def harvest_from_page(qid, url_base):
    """Collect 1w+ answers currently visible; returns count added."""
    try:
        s = js(EXTRACT_QS)
        items = json.loads(s)
    except Exception as e:
        log("extract err: " + repr(e))
        return 0
    added = 0
    rows = []
    for it in items:
        aid = it['aid']
        k = key_of(aid)
        if k in onesw:
            continue
        likes = parse_like(it.get('likeText'))
        if likes < 10000:
            continue
        rec = {'key': k, 'url': it['url'], 'title': it.get('title', ''), 'author': it.get('author', ''),
               'likeText': it.get('likeText', ''), 'likes': likes, 't': round(time.time()),
               'qid': qid, 'origin': 'question:' + qid}
        onesw[k] = rec
        rows.append(rec)
        added += 1
    if rows:
        with open(OUT, 'a', encoding='utf-8') as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
    return added

# build seed qids: from answer items and question-only feed items
qids = set()
for k, rec in onesw.items():
    if k.startswith('answer:'):
        m = re.search(r'/question/([0-9]+)', rec.get('url', ''))
        if m:
            qids.add(m.group(1))
# also question-only feed items (links to a question with no answer):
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
            if rec.get('key', '').startswith('question:'):
                m = re.search(r'/question/([0-9]+)', rec.get('url', ''))
                if m:
                    qids.add(m.group(1))
            if 'q' in rec and rec.get('q'):
                qids.add(str(rec['q']))
qids.discard('')
# prioritize qids with high base likes
def q_priority(qid):
    best = 0
    for rec in onesw.values():
        if ('/question/' + qid) in rec.get('url', ''):
            best = max(best, rec.get('likes', 0))
    return -best  # order desc by best likes
qlist = sorted(qids, key=q_priority)
log(f"candidate questions: {len(qlist)}")

t0 = time.time()
processed = 0
for qid in qlist:
    if len(onesw) >= TARGET_ONES:
        log("reached target " + str(len(onesw)))
        break
    if qid in done_qids:
        continue
    processed += 1
    url = 'https://www.zhihu.com/question/' + qid
    try:
        goto_url(url)
        wait_for_load(20)
        time.sleep(1.0)
        # scroll down a bit to load more answers
        try:
            js("window.scrollBy(0, 1200)")
            time.sleep(0.6)
            js("window.scrollBy(0, 1600)")
            time.sleep(0.8)
        except Exception:
            pass
    except Exception as e:
        log(f"qid={qid} nav err: {repr(e)[:100]}")
        with open(QPROG, 'a', encoding='utf-8') as f:
            f.write(json.dumps({'qid': qid, 't': time.time()}) + '\n')
        continue
    added = harvest_from_page(qid, url)
    with open(QPROG, 'a', encoding='utf-8') as f:
        f.write(json.dumps({'qid': qid, 'added': added, 't': time.time()}) + '\n')
    log(f"[{processed}/{len(qlist)}] qid={qid} added_1w={added} total_ones={len(onesw)} elapsed={int(time.time()-t0)}s")
    if added == 0:
        # maybe the page is a login wall right now; try scrolling more once
        try:
            for _ in range(3):
                js("window.scrollBy(0, 800)")
                time.sleep(0.7)
            added = harvest_from_page(qid, url)
            if added:
                log(f"  second pass added {added}")
        except Exception:
            pass

save_ones()
log(f"QHARVEST DONE processed={processed} qids={len(qlist)} ones={len(onesw)} elapsed={int(time.time()-t0)}s")