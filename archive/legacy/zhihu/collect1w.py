# Phase 1 (v2): cycle through fresh zhihu.com recommendation feeds, scroll each briefly,
# harvesting every item with >=10000 likes. Repeat until target reached or reload budget spent.
# Runs through the browser-harness CLI (helpers pre-imported).
import json, re, time, os

WORK = "/Users/x/Desktop/projects/zhihu/_work"
OUT = WORK + "/feed_items.jsonl"
ONES = WORK + "/items_1w.jsonl"
STATE = WORK + "/state.json"

TARGET = 115
SESSION_SCROLLS = 10        # scrolls before reloading for a fresh feed
RELOAD_MAX = 90
SLEEP = 1.0
WALL_CLOCK_CAP = 3600.0

start_all = time.time()

def log(msg):
    print(msg, flush=True)

# ---- ensure we are on zhihu tab ----
try:
    tabs = list_tabs(include_chrome=False)
    zh_tid = None
    for t in tabs:
        if 'zhihu.com' in (t.get('url') or ''):
            zh_tid = t.get('targetId') or t.get('target_id')
            break
    if zh_tid:
        switch_tab(zh_tid)
    else:
        zh_tid = new_tab("https://www.zhihu.com/")
    pi = page_info()
    if 'zhihu.com' not in (pi.get('url') or ''):
        goto_url("https://www.zhihu.com/")
        wait_for_load(20)
    log("tab ready: " + str(pi.get('url')))
except Exception as e:
    log("tab setup warn: " + repr(e))

EXTRACT = r"""
(() => {
  const out = [];
  const cards = document.querySelectorAll('.ContentItem');
  const seen = {};
  for (const c of cards) {
    const a = c.querySelector('a[href*="/question/"], a[href*="/p/"], a[href*="/pin/"], a[href*="/zvideo/"]');
    if (!a) continue;
    const href = a.getAttribute('href') || '';
    if (!href) continue;
    let url; try { url = new URL(href, location.href).href; } catch (e) { continue; }
    if (!/zhihu\.com\/(question|zhuanlan|pin|zvideo)/.test(url)) continue;
    if (seen[url]) continue; seen[url] = 1;
    let vb = c.querySelector('.VoteButton');
    let likeText = vb ? (vb.textContent || '').replace(/[\s\u200b\u200e\u200f]/g,'').replace(/^赞同/,'') : '';
    let titleEl = c.querySelector('h2, .ContentItem-title');
    let title = titleEl ? (titleEl.textContent||'').trim() : '';
    if (!title) { const ex = c.querySelector('.RichContent-inner'); title = ex ? (ex.textContent||'').trim().slice(0,80) : ''; }
    const aut = c.querySelector('.AuthorInfo-name');
    const author = aut ? (aut.textContent||'').trim() : '';
    out.push({url, likeText, title, author});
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

def key_of(url):
    m = re.search(r'/question/([0-9]+)/answer/([0-9]+)', url)
    if m:
        return 'answer:' + m.group(2)
    m = re.search(r'zhuanlan\.zhihu\.com/p/([0-9]+)', url)
    if m:
        return 'post:' + m.group(1)
    m = re.search(r'zhihu\.com/question/([0-9]+)', url)
    if m:
        return 'question:' + m.group(1)
    m = re.search(r'zhihu\.com/pin/([0-9]+)', url)
    if m:
        return 'pin:' + m.group(1)
    m = re.search(r'zhihu\.com/zvideo/([0-9]+)', url)
    if m:
        return 'zvideo:' + m.group(1)
    return 'url:' + url

# --- state ---
seen = set()
onesw = {}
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
            k = rec.get('key', key_of(rec.get('url', '')))
            seen.add(k)
            if rec.get('likes', 0) >= 10000 and k not in onesw:
                onesw[k] = rec
log(f"loaded: seen={len(seen)} ones={len(onesw)}")

def save_ones():
    tmp2 = ONES + '.tmp'
    with open(tmp2, 'w', encoding='utf-8') as f:
        for rec in onesw.values():
            f.write(json.dumps(rec, ensure_ascii=False) + '\n')
    os.replace(tmp2, ONES)
    with open(STATE, 'w', encoding='utf-8') as f:
        json.dump({'seen': len(seen), 'ones': len(onesw), 'updated': time.time()}, f)

def harvest():
    try:
        s = js(EXTRACT)
        items = json.loads(s)
    except Exception as e:
        log("extract err: " + repr(e))
        return
    new_recs = []
    for it in items:
        if not it.get('url'):
            continue
        k = key_of(it['url'])
        if k in seen:
            continue
        seen.add(k)
        likes = parse_like(it.get('likeText'))
        rec = {'key': k, 'url': it['url'], 'title': it.get('title', ''), 'author': it.get('author', ''),
               'likeText': it.get('likeText', ''), 'likes': likes, 't': round(time.time())}
        new_recs.append(rec)
        if likes >= 10000 and k not in onesw:
            onesw[k] = rec
    if new_recs:
        with open(OUT, 'a', encoding='utf-8') as f:
            for r in new_recs:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')

def reload_fresh():
    try:
        goto_url("https://www.zhihu.com/")
        wait_for_load(20)
    except Exception:
        pass
    time.sleep(1.3)

t0 = time.time()
reloads = 0
scrolls = 0
loop = 0
try:
    js("window.scrollTo(0, 0)")
except Exception:
    pass
harvest()
seen_at_session_start = len(seen)
while loop < 90000:
    loop += 1
    if len(onesw) >= TARGET:
        log("reached target " + str(len(onesw)))
        break
    if time.time() - t0 > WALL_CLOCK_CAP:
        log("wall clock cap")
        break

    try:
        js("window.scrollBy(0, 1500)")
    except Exception:
        pass
    time.sleep(0.7)
    harvest()
    scrolls += 1

    if loop % 10 == 0:
        log(f"[t={int(time.time()-t0)}s loop={loop}] seen={len(seen)} ones={len(onesw)} reloads={reloads} session_gain={len(seen)-seen_at_session_start}")

    if scrolls >= SESSION_SCROLLS:
        if reloads >= RELOAD_MAX:
            log("max reloads reached")
            break
        reloads += 1
        log(f"RELOAD #{reloads} ones={len(onesw)} seen={len(seen)} session_gain={len(seen)-seen_at_session_start}")
        save_ones()
        reload_fresh()
        seen_at_session_start = len(seen)
        scrolls = 0
        harvest()
        continue

save_ones()
log(f"DONE seen={len(seen)} ones={len(onesw)} reloads={reloads} loops={loop} elapsed={int(time.time()-t0)}s")