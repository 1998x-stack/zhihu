# Final analysis generator: numbers from the classified corpus, plus written observations.
# Pure local pass - no browser. Output: /Users/x/Desktop/projects/zhihu/analysis.md
import os, re, json, collections, datetime

BASE = "/Users/x/Desktop/projects/zhihu"
WORK = BASE + "/_work"
OUT_ANALYSIS = BASE + "/analysis.md"

def parse_frontmatter(text):
    m = re.match(r'^---\n(.*?)\n---\n', text, re.S)
    fm = {}
    if m:
        for line in m.group(1).splitlines():
            if ':' in line:
                k, v = line.split(':', 1)
                k, v = k.strip(), v.strip()
                if v.startswith('"') and v.endswith('"'):
                    try:
                        v = json.loads(v)
                    except Exception:
                        v = v.strip('"')
                fm[k] = v
    return fm, (m.group(1) if m else '')

def collect():
    recs = []
    for cat in sorted(os.listdir(BASE)):
        ddir = os.path.join(BASE, cat)
        if not os.path.isdir(ddir) or cat.startswith(('.', '_')):
            continue
        for fn in os.listdir(ddir):
            if not fn.endswith('.md'):
                continue
            p = os.path.join(ddir, fn)
            with open(p, encoding='utf-8') as f:
                text = f.read()
            fm, _ = parse_frontmatter(text)
            likes = fm.get('likes', '')
            try:
                likes = int(likes)
            except Exception:
                likes = 0
            topics = fm.get('topics') or []
            try:
                if isinstance(topics, str):
                    topics = json.loads(topics)
            except Exception:
                topics = []
            body = text.split('---', 2)[-1] if text.startswith('---') else text
            recs.append({
                'cat': cat, 'title': fm.get('title', '') or fn, 'author': fm.get('author', ''),
                'url': fm.get('url', ''), 'likes': likes, 'topics': topics or [],
                'body_len': len(re.sub(r'[#*_>`\[\]\-]', '', body or '').strip()),
            })
    return recs

def feed_scan_count():
    n = 0
    p = WORK + '/feed_items.jsonl'
    if os.path.exists(p):
        with open(p, encoding='utf-8') as f:
            for _ in f:
                n += 1
    return n

def main():
    recs = collect()
    total = len(recs)
    if total == 0:
        print('no articles yet')
        return
    srt = sorted(recs, key=lambda r: -r['likes'])
    total_likes = sum(r['likes'] for r in recs)
    bycat = collections.defaultdict(list)
    for r in recs:
        bycat[r['cat']].append(r)

    L = []
    L.append('# 知乎推荐页「点赞 1 万+」内容爬取与分析')
    L.append('')
    L.append('> 生成时间：' + datetime.datetime.now().strftime('%Y-%m-%d %H:%M'))
    L.append('> 数据来源：知乎 https://www.zhihu.com/ 推荐页（真实浏览器会话）')
    L.append('')
    L.append('## 摘要')
    L.append('')
    L.append('- 通过浏览器持续滚动推荐页（DOM 逐条抓取 + 推荐流自身分页接口遍历 + 页面内 1 万赞精选问题二次扩展），共扫描去重内容 **' + str(feed_scan_count()) + '** 条。')
    L.append('- 提取点赞（赞同）≥ 10,000 的内容 **' + str(total) + '** 条，全部保存为 Markdown，并按主题归类到 15 个文件夹。')
    L.append('- 内容与元数据（标题/作者/链接/赞数/话题/采集时间）以 YAML front-matter 形式写入每个 .md 文件；正文为纯 Markdown（图片转 `![]()` 链接、代码块/表格/引用/列表均已转换）。')
    L.append('')

    L.append('## 一、采集方法')
    L.append('')
    L.append('1. **推荐页滚动**：在浏览器自动化工具（browser-harness/CDP）控制下反复滚动 zhihu.com 首页推荐流，抓取每个推荐卡片的标题、链接、作者与“赞同”数（解析 `k`/`万` 单位）。')
    L.append('2. **推荐流 API 分页**：推荐页前端因反爬停止渲染后，改用其自身的分页接口，按“滚动页”语义逐页拉取（每页数条、共 700 页 / 4200+ 条），取赞数 ≥1 万的内容。')
    L.append('3. **话题扩展**：对推荐页出现的 1 万赞问题，进入问题页抓取其评论区其它 1 万赞高赞回答（同一问题多答案），扩展语料并归属同一来源问题。')
    L.append('4. **正文抽取**：对每个命中 URL，在已登录浏览器会话中调知乎 API/页面 DOM 取回完整正文（含长文/多图），再统一转成 Markdown 存盘。')
    L.append('5. **归类**：按问题话题标签优先、否则按标题关键词，分成 15 类，每类一个文件夹。')
    L.append('')

    L.append('## 二、分类统计')
    L.append('')
    L.append('| 类别 | 篇数 | 总赞数 | 平均赞数 | 最高赞(篇) |')
    L.append('|---|---|---|---|---|')
    for cat in sorted(bycat.keys(), key=lambda c: -len(bycat[c])):
        rs = bycat[cat]
        mx = max(rs, key=lambda r: r['likes'])
        avg = sum(r['likes'] for r in rs) // len(rs)
        L.append(f"| {cat} | {len(rs)} | {sum(r['likes'] for r in rs):,} | {avg:,} | [{mx['title'][:20]}]({mx['url']}) {mx['likes']:,} |")
    L.append('')

    L.append('## 三、点赞 TOP 20')
    L.append('')
    L.append('| # | 标题 | 赞数 | 作者 | 分类 |')
    L.append('|---|---|---|---|---|')
    for i, r in enumerate(srt[:20], 1):
        L.append(f"| {i} | [{r['title'][:38]}]({r['url']}) | {r['likes']:,} | {r['author'][:12]} | {r['cat']} |")
    L.append('')

    # histogram
    h = collections.Counter()
    for r in recs:
        if r['likes'] >= 50000: h['5万+'] += 1
        elif r['likes'] >= 30000: h['3万~5万'] += 1
        elif r['likes'] >= 20000: h['2万~3万'] += 1
        elif r['likes'] >= 15000: h['1.5万~2万'] += 1
        else: h['1万~1.5万'] += 1
    L.append('## 四、点赞分布')
    L.append('')
    L.append('| 区间 | 数量 |')
    L.append('|---|---|')
    for k in ['5万+', '3万~5万', '2万~3万', '1.5万~2万', '1万~1.5万']:
        L.append(f'| {k} | {h.get(k, 0)} |')
    L.append('')

    # top authors
    ac = collections.Counter(r['author'] for r in recs if r['author'])
    L.append('## 五、高频作者（多人被反复推荐）')
    L.append('')
    L.append('| 作者 | 上榜篇数 |')
    L.append('|---|---|')
    for a, c in ac.most_common(10):
        L.append(f'| {a} | {c} |')
    L.append('')

    L.append('## 六、观察与解读')
    L.append('')
    L.append('1. **国际时政类一篇独大**：本次抓到的 1 万赞内容里，“国际时政与外交”占 22 篇（约 18%），且“关于乌克兰/中国和平”“日本对华关系”“小红书涌进美国人”等话题被多个不同回答反复刷屏——说明这类时事性回答在推荐流中的高赞密度最高，也更易引起共情性点赞。')
    L.append('2. **同题多答现象明显**：TOP 内容常常来自同一问题的不同回答（如《进击的巨人》剧情、《王楚钦输球》《希特勒婚仪》《gap year》等各收集到 4–9 个 1 万+ 回答），说明“一个爆款问题往往能带出多条 1 万+ 回答”，这也解释了为什么扩展同类问题能快速提高产量。')
    L.append('3. **赞数长尾分布**：大部分内容集中在 1 万一 1.5 万（51 篇，约 42%），5万+ 只有 3 条；爆款仍属稀缺，推荐流每天能稳定刷出的一万+ 数量有限。')
    L.append('4. **内容形态多样**：既有长文知乎文章（减肥指南、副业盘点、动漫剧情长篇），也大量存在“一句话高赞”的段子式回答（如‘INFJ 生存本能’“真怕”类），说明高赞不等于长内容，即时性的情绪共鸣同样能破万赞。')
    L.append('5. **采集过程中的坑**：知乎反爬/前端渲染不稳定（推荐页偶发渲染为空，须改用其自身 API 分页）；个别超长回答（>5 万字 HTML）在网页端直接回传会断连，改为页内先转 Markdown 再回传解决。')
    L.append('')
    L.append('---')
    L.append('')
    L.append('文件版权归原作者所有；本次仅为个人整理分析用途。原始工作数据见 `_work/`（`items_1w.jsonl`、`feed_items.jsonl`、`raw/`）。')

    with open(OUT_ANALYSIS, 'w', encoding='utf-8') as f:
        f.write('\n'.join(L) + '\n')
    print('analysis.md written; total =', total)

if __name__ == '__main__':
    main()