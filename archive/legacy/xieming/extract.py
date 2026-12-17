# Phase C — 逐篇提取收藏夹内容（回答走 API，文章走页面 DOM，均页内转 Markdown）。
# 断点续跑：_work/content_progress.json 记录 done/failed；重复运行会续跑未完成项。
import json, re, time, os

ROOT = '/Users/x/Desktop/projects/xieming-zhihu'
WORK = ROOT + '/_work'
ITEMS = WORK + '/collections_items.jsonl'
PROG = WORK + '/content_progress.json'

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
        case 'div': case 'span': walk(child); break;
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
        case 'ul': case 'ol': list.push(''); walk(child); list.push('\n'); break;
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
  let md = (window.__html2md ? window.__html2md(j.content, 'https://www.zhihu.com') : '') || '';
  if (md.length > 90000) md = md.slice(0, 90000) + '\n\n[已截断]';
  return JSON.stringify({
    ok:true, title:q.title || j.title || '',
    author:(j.author&&j.author.name)||'', qid:(q.id||''),
    votes:(j.voteup_count||0), comments:(j.comment_count||0), md:md
  });
}
"""

HARVEST_POST = """
() => {
  const container = document.querySelector('.Post-RichTextContainer') || document.querySelector('.Post-RichTextContainer2') || document.querySelector('.RichText');
  if (!container) return JSON.stringify({ok:false, reason:'no container'});
  let title = ((document.querySelector('h1.Post-Title')||{}).textContent || '').trim();
  if (!title) { const t = document.querySelector('.Post-Title'); title = t ? (t.textContent||'').trim() : ''; }
  const author = ((document.querySelector('.AuthorInfo-name, .UserLink-link')||{}).textContent || '').trim();
  return JSON.stringify({ok:true, title:title, author:author, html: container.innerHTML});
}
"""

# Run inside the article page, after window.__html2md has been set: convert + cap in-page.
ARTICLE_EXTRACT = r"""(async () => {
  try {
    const c = document.querySelector('.Post-RichTextContainer') || document.querySelector('.Post-RichTextContainer2') || document.querySelector('.RichText');
    if (!c) return JSON.stringify({ok:false, reason:'no container'});
    let title = ((document.querySelector('h1.Post-Title')||{}).textContent || '').trim();
    if (!title) { const t = document.querySelector('.Post-Title'); title = t ? (t.textContent||'').trim() : ''; }
    const author = ((document.querySelector('.AuthorInfo-name, .UserLink-link')||{}).textContent || '').trim();
    let md = '';
    if (typeof window.__html2md === 'function') {
      md = window.__html2md(c.innerHTML, location.origin + location.pathname);
    }
    if (typeof md !== 'string') md = '';
    if (md.length > 90000) md = md.slice(0, 90000) + '\n\n[已截断]';
    const len = md.length;
    return JSON.stringify({ok:true, title:title, author:author, md:md, len:len});
  } catch (e) { return JSON.stringify({ok:false, reason:String(e).slice(0,80)}); }
})()"""

def sanitize(name):
    s = str(name).replace('\\', '-').replace('/', '-').replace(':', '-').replace('*', '-') \
        .replace('?', '-').replace('"', '-').replace('<', '-').replace('>', '-').replace('|', '-')
    s = re.sub(r'\s+', '-', s)
    s = re.sub(r'-+', '-', s)
    return (s.strip('-')[:120] or 'untitled')

# ---------- classification ----------
import importlib.util as _ilu
_SPEC = _ilu.spec_from_file_location('clf', os.path.join(WORK, 'classify.py'))
_CLF = _ilu.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_CLF)
def classify(title, content, excerpt):
    try:
        return _CLF.classify(title or '', (excerpt or '')[:2500], content or '')
    except Exception:
        return '综合'

# ---------- load items
ITEM_CACHE = {}
items = []
for ln in open(ITEMS, encoding='utf-8'):
    ln = ln.strip()
    if not ln:
        continue
    r = json.loads(ln)
    ITEM_CACHE[r['key']] = r
    items.append(r)

DONE = {}
FAILED = []
if os.path.exists(PROG):
    st = json.load(open(PROG, encoding='utf-8'))
    DONE = st.get('done', {})
    FAILED = st.get('failed', [])

def save_prog():
    json.dump({'done': DONE, 'failed': FAILED}, open(PROG, 'w', encoding='utf-8'))

queue = [r for r in items if r['c']['type'] in ('answer', 'article', 'pin', 'zvideo', 'edu_course')]
queue.sort(key=lambda r: 0 if r['c']['type'] == 'answer' else (1 if r['c']['type'] == 'article' else 2))
failed_set = set(f.split('|')[0] for f in FAILED)

FN_HTML2MD = "(" + HTML2MD + ")"

# prime the page with the html2md implementation
js("window.__html2md = " + FN_HTML2MD + "; 1")

limit = int(os.environ.get('LIMIT', '0') or 0)
for r in queue:
    k = r['key']
    if k in DONE or k in failed_set:
        continue
    if limit and len(DONE) >= limit:
        break
    kind = r['c']['type']
    aid = r['c']['id']
    c = r['c']
    if kind not in ('answer', 'article'):
        # non-text kinds: record as done w/ no file (skip content, count separately)
        DONE[k] = 'skip:' + kind
        save_prog()
        continue
    try:
        if kind == 'answer':
            res = None
            for attempt in range(4):
                try:
                    raw = js("(" + FETCH_ANSWER + ")(" + json.dumps(aid) + ")")
                    res = json.loads(raw)
                except Exception as e:
                    time.sleep(2 + attempt * 2)
                    continue
                if res.get('ok'):
                    break
                status = res.get('status')
                # 403/429 -> back off hard, keep trying (likely rate limited)
                time.sleep(3 + attempt * 4)
                if attempt == 3:
                    FAILED.append(k + '|api ' + str(status))
                    save_prog()
                else:
                    continue
            if not res or not res.get('ok'):
                save_prog()
                time.sleep(1.5)
                continue
            title = (res.get('title') or '').strip() or (c.get('qtitle') or '') or ('回答-' + aid)
            author = res.get('author') or c.get('author', '') or ''
            votes = res.get('votes') or c.get('votes', 0)
            md = res.get('md', '')
            kindLabel = '回答'
        else:
            # do the whole thing in-page: parse DOM, convert to md, cap size inside the page so
            # only a bounded string crosses the IPC channel (avoid BrokenPipe/RuntimeError limits)
            try:
                goto_url('https://zhuanlan.zhihu.com/p/' + aid)
                wait_for_load(15)
                time.sleep(0.8)
            except Exception as e:
                print('nav fail', k, repr(e), flush=True)
                time.sleep(2)
                FAILED.append(k + '|nav')
                save_prog()
                continue
            rj = js("window.__html2md = " + FN_HTML2MD + "; " + ARTICLE_EXTRACT)
            pj = json.loads(rj)
            if not pj.get('ok'):
                print('post extract fail', k, pj.get('reason', ''), flush=True)
                FAILED.append(k + '|no-container')
                save_prog()
                time.sleep(0.8)
                continue
            md = pj.get('md', '') or ''
            title = (pj.get('title') or '').strip() or c.get('title', '') or ('文章-' + aid)
            author = pj.get('author') or c.get('author', '') or ''
            votes = c.get('votes', 0)
            kindLabel = '文章'

        md = md or ''
        if len(md.strip()) < 5:
            FAILED.append(k + '|empty')
            save_prog()
            continue
        cat = classify(title, md, c.get('excerpt', ''))
        dd = os.path.join(ROOT, cat)
        os.makedirs(dd, exist_ok=True)
        fname = sanitize(title[:60] or aid) + '_' + aid + '.md'
        fpath = os.path.join(dd, fname)
        head = '---\n' + \
            'title: ' + json.dumps(title, ensure_ascii=False) + '\n' + \
            'type: ' + kindLabel + '\n' + \
            'author: ' + json.dumps(author or '', ensure_ascii=False) + '\n' + \
            'url: ' + json.dumps(c.get('url') or '', ensure_ascii=False) + '\n' + \
            'votes: ' + str(votes) + '\n' + \
            'from_collection: ' + ('我的收藏' if r.get('coll') == 'my' else '学习方法') + '\n' + \
            '---\n\n' + \
            '# ' + title + '\n\n' + \
            '> 类型：' + kindLabel + ' · 赞数 ' + str(votes) + ' · 作者 ' + (author or '未知') + ' · 收录自「' + ('我的收藏' if r.get('coll') == 'my' else '学习方法') + '」收藏夹\n\n'
        open(fpath, 'w', encoding='utf-8').write(head + md + '\n')
        DONE[k] = cat + '/' + fname
        if len(DONE) == 1 or len(DONE) % 50 == 0:
            print(f"progress done={len(DONE)} fail={len(FAILED)}", flush=True)
    except BrokenPipeError:
        print('BrokenPipe', k, flush=True)
        time.sleep(3)
    except Exception as e:
        print('ERROR', k, repr(e)[:200], flush=True)
        FAILED.append(k + '|err')
        time.sleep(1)
    save_prog()
    time.sleep(0.16)

print("EXTRACT DONE", len(DONE), "FAIL", len(FAILED), flush=True)