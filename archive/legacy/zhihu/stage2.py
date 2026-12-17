# Phase 2: extract full content + topics for each 1w+ item collected in Phase 1.
# Runs through the browser-harness CLI (helpers pre-imported).
# Answers: fetched via in-page Zhihu API (no navigation).
# Articles(posts): fetched by navigating the tab to zhuanlan page and reading DOM.
import json, re, time, os, sys

WORK = "/Users/x/Desktop/projects/zhihu/_work"
ONES = WORK + "/items_1w.jsonl"
RAW = WORK + "/raw"
MANIFEST = WORK + "/manifest.jsonl"
PROG = WORK + "/phase2_progress.jsonl"

os.makedirs(RAW, exist_ok=True)

def log(msg):
    print(msg, flush=True)

# ---------- JS snippets ----------
HTML2MD = r"""
(html, baseUrl) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const root = doc.body;
  const list = [];
  const walk = (node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) { list.push(child.textContent); return; }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      const tag = child.tagName.toLowerCase();
      switch (tag) {
        case '#comment': case 'script': case 'style': case 'noscript': case 'link': case 'meta': case 'title': case 'head': case 'iframe': break;
        case 'br': list.push('\n'); break;
        case 'h1': list.push('\n\n# '); walk(child); list.push('\n\n'); break;
        case 'h2': list.push('\n\n## '); walk(child); list.push('\n\n'); break;
        case 'h3': list.push('\n\n### '); walk(child); list.push('\n\n'); break;
        case 'h4': list.push('\n\n#### '); walk(child); list.push('\n\n'); break;
        case 'h5': case 'h6': list.push('\n\n##### '); walk(child); list.push('\n\n'); break;
        case 'p': walk(child); list.push('\n\n'); break;
        case 'div': walk(child); break;
        case 'span': walk(child); break;
        case 'strong': case 'b': list.push('**'); walk(child); list.push('**'); break;
        case 'em': case 'i': list.push('*'); walk(child); list.push('*'); break;
        case 'a': {
          let href = child.getAttribute('href') || '';
          try { href = new URL(href, baseUrl).href; } catch (e) {}
          list.push('['); walk(child); list.push('](' + href + ')');
          break;
        }
        case 'code': {
          const inPre = child.parentElement && child.parentElement.tagName.toLowerCase() === 'pre';
          if (!inPre) list.push('`');
          walk(child);
          if (!inPre) list.push('`');
          break;
        }
        case 'pre': list.push('\n\n```\n'); walk(child); list.push('\n```\n\n'); break;
        case 'ul': list.push(''); walk(child); list.push('\n'); break;
        case 'ol': list.push(''); walk(child); list.push('\n'); break;
        case 'li': list.push('- '); walk(child); list.push('\n'); break;
        case 'blockquote': list.push('> '); walk(child); list.push('\n\n'); break;
        case 'hr': list.push('\n\n---\n\n'); break;
        case 'img': {
          const src = child.getAttribute('data-originalsrc') || child.getAttribute('data-actualsrc') || child.getAttribute('data-src') || child.getAttribute('src') || '';
          const alt = child.getAttribute('alt') || '';
          list.push('![' + (alt || 'image') + '](' + src + ')');
          break;
        }
        case 'figure': list.push('\n'); walk(child); list.push('\n'); break;
        case 'figcaption': list.push('\n*'); walk(child); list.push('*\n'); break;
        case 'video': list.push('\n[视频播放地址不可内嵌]\n'); break;
        default: walk(child); break;
      }
    });
  };
  walk(root);
  let md = list.join('').replace(/\n{3,}/g, '\n\n').trim();
  return md;
}
"""

FETCH_ANSWER = r"""
async (aid) => {
  const url = 'https://www.zhihu.com/api/v4/answers/' + aid + '?include=content';
  const r = await fetch(url, {credentials:'include', headers:{'x-requested-with':'fetch'}});
  let j; try { j = await r.json(); } catch (e) { return JSON.stringify({ok:false, status:r.status}); }
  if (!j || !j.content) return JSON.stringify({ok:false, status:r.status});
  const q = j.question || {};
  const md = (window.__html2md ? window.__html2md(j.content, 'https://www.zhihu.com') : '') || '';
  return JSON.stringify({
    ok:true, title:q.title || j.title || '',
    author:(j.author&&j.author.name)||'', qid:(q.id||''), md: md
  });
}
"""

FETCH_TOPICS = r"""
async (qid) => {
  try {
    const r = await fetch('https://www.zhihu.com/question/' + qid, {credentials:'include'});
    const t = await r.text();
    const doc = new DOMParser().parseFromString(t, 'text/html');
    const topics = [...doc.querySelectorAll('a.Link[href*="/topic/"], .TopicLink')]
      .map(a => (a.textContent||'').trim()).filter(x => x && !x.startsWith('.css'));
    return JSON.stringify([...new Set(topics)].slice(0, 8));
  } catch (e) {
    return JSON.stringify([]);
  }
}
"""

HARVEST_POST = r"""
() => {
  const container = document.querySelector('.Post-RichTextContainer') || document.querySelector('.RichText');
  if (!container) return JSON.stringify({ok:false, reason:'no container'});
  const title = (document.querySelector('h1.Post-Title, .Post-Title')||{}).textContent || '';
  const topicEls = [...document.querySelectorAll('a[href*="/topic/"], .Tag')];
  const topics = [...new Set(topicEls.map(a => (a.textContent||'').trim()).filter(x => x && !x.startsWith('.css')))].slice(0,8);
  return JSON.stringify({ok:true, title:title.trim(), topics: topics, html: container.innerHTML});
}
"""

# ---------- helpers ----------
def key_of(url):
    m = re.search(r'/question/([0-9]+)/answer/([0-9]+)', url)
    if m: return 'answer:' + m.group(2)
    m = re.search(r'zhuanlan\.zhihu\.com/p/([0-9]+)', url)
    if m: return 'post:' + m.group(1)
    m = re.search(r'zhihu\.com/question/([0-9]+)', url)
    if m: return 'question:' + m.group(1)
    m = re.search(r'zhihu\.com/pin/([0-9]+)', url)
    if m: return 'pin:' + m.group(1)
    m = re.search(r'zhihu\.com/zvideo/([0-9]+)', url)
    if m: return 'zvideo:' + m.group(1)
    return 'url:' + url

def slugify(s, maxlen=60):
    s = (s or '').strip().replace('/', '_').replace('\\', '_').replace(':', '：')
    s = re.sub(r'[<>"|?*\[\]`#=]', '', s)
    s = s.replace(' ', '')
    s = s.replace('\n', '').replace('\r', '')
    if len(s) > maxlen:
        s = s[:maxlen]
    return s or '未命名'

def sanitize_key(k):
    return re.sub(r'[^0-9A-Za-z_]+', '_', k)

sanitize = sanitize_key

done_keys = set()
if os.path.exists(PROG):
    with open(PROG, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    done_keys.add(json.loads(line)['key'])
                except Exception:
                    pass

log(f"already done: {len(done_keys)}")

# ---------- main ----------
try:
    tabs = list_tabs(include_chrome=False)
    zh = None
    for t in tabs:
        if 'zhihu.com' in (t.get('url') or ''):
            zh = t
            break
    if zh:
        switch_tab(zh['targetId'])
    else:
        new_tab("https://www.zhihu.com/")
except Exception as e:
    log("tab warn: " + repr(e))

items = []
with open(ONES, encoding='utf-8') as f:
    for line in f:
        line = line.strip()
        if line and line[0] == '{':
            try:
                items.append(json.loads(line))
            except Exception:
                pass
# sort by likes desc
items.sort(key=lambda r: r.get('likes', 0), reverse=True)
log(f"total 1w items to process: {len(items)}")

# make a JS function global for conversion
js(f"window.__html2md = {HTML2MD};")

topics_cache = {}

done = 0
skipped = []

def process_item(idx, it):
    global done
    k = it['key']
    kind = k.split(':')[0]
    md_text = None
    topics_list = []
    title = it.get('title', '')
    author = it.get('author', '') or ''
    if kind == 'answer':
        aid = k.split(':')[1]
        js("if(!window.__html2md){window.__html2md=" + HTML2MD + "}")
        raw = js("(" + FETCH_ANSWER + ")(" + json.dumps(aid) + ")")
        ansj = json.loads(raw)
        if not ansj.get('ok'):
            return ('fail', 'answer api failed', k)
        title = ansj.get('title', '') or title
        author = ansj.get('author', '') or author
        qid = str(ansj.get('qid') or '')
        md_text = ansj.get('md', '')
        if qid in topics_cache:
            topics_list = topics_cache[qid]
        elif qid:
            rawt = js("(" + FETCH_TOPICS + ")(" + json.dumps(qid) + ")")
            topics_list = json.loads(rawt)
            topics_cache[qid] = topics_list
    elif kind == 'post':
        pid = k.split(':')[1]
        inventurl = 'https://zhuanlan.zhihu.com/p/' + pid
        try:
            goto_url(inventurl)
            wait_for_load(20)
            time.sleep(1.2)
        except Exception as e:
            return ('post', 'nav fail ' + repr(e), k)
        raw = js("(" + HARVEST_POST + ")()")
        pj = json.loads(raw)
        if not pj.get('ok'):
            return ('post', 'post extract fail', k)
        title = pj.get('title', '') or title
        topics_list = pj.get('topics', [])
        md_text = js("window.__html2md=" + HTML2MD + "; __html2md(" + json.dumps(pj.get('html', '')) + ", " + json.dumps(inventurl) + ")")
    elif kind in ('pin', 'zvideo'):
        return (kind, kind + ' not text-article', k)
    else:
        return (kind, 'unhandled', k)

    if not md_text or len(md_text.strip()) < 5:
        return (kind, 'empty content too short', k)

    front = "---\n"
    front += "title: " + json.dumps(title, ensure_ascii=False) + "\n"
    front += "author: " + json.dumps(author, ensure_ascii=False) + "\n"
    front += "url: " + str(it.get('url', '')) + "\n"
    front += "likes: " + str(it.get('likes', 0)) + "\n"
    front += "source_like_text: " + json.dumps(it.get('likeText', ''), ensure_ascii=False) + "\n"
    front += "topics: " + json.dumps(topics_list, ensure_ascii=False) + "\n"
    front += "collected: " + time.strftime('%Y-%m-%d %H:%M:%S') + "\n"
    front += "---\n\n"
    body = front + "# " + title + "\n\n" + md_text + "\n"

    fn = sanitize(k) + ".md"
    with open(os.path.join(RAW, fn), 'w', encoding='utf-8') as f:
        f.write(body)
    with open(PROG, 'a', encoding='utf-8') as f:
        f.write(json.dumps({'key': k, 't': time.time()}) + '\n')
    done += 1
    log(f"[{idx+1}] OK {kind} key={k} title={title[:30]!r} likes={it.get('likes')} len={len(md_text)}")
    return None

def run_pass(pred, label):
    global done
    done_local = 0
    for idx, it in enumerate(items):
        if not pred(it):
            continue
        k = it['key']
        if k in done_keys:
            continue
        try:
            r = process_item(idx, it)
            if r:
                skipped.append((k, r[0], r[1]))
                log(f"[{label} {idx+1}] SKIP key={k} kind={r[0]} reason={r[1][:80]}")
            else:
                done_local += 1
        except Exception as e:
            skipped.append((k, 'exception', repr(e)))
            log(f"[{label} {idx+1}] ERROR key={k}: {repr(e)[:160]}")
    log(f"PASS {label} done_this_pass={done_local}")

# Pass A: answers via API (stay on www.zhihu.com origin)
run_pass(lambda it: it['key'].startswith('answer:'), 'answers')

# Pass B: posts via navigation
run_pass(lambda it: it['key'].startswith('post:'), 'posts')

skipped_kinds = {}
for (k, kind, why) in skipped:
    skipped_kinds[kind] = skipped_kinds.get(kind, 0) + 1
log(f"PHASE2 DONE success={done} skipped_by_kind={skipped_kinds}")