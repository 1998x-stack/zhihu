// Zhihu follow — build base .md files per article under zhihu-follow/<category>/.
// Reads the filtered dataset, classifies each article, writes:
//   <category>/<sanitized-qtitle[:60]>_<aid>.md  (YAML head + markdown body)
// Usage: node build.mjs [input.json] [write|count]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { classify, sanitize } from './classify.mjs';

const ROOT = '/Users/x/Desktop/projects/zhihu-follow';
const SRC = process.argv[2] || join(ROOT, 'raw/articles_filtered.json');
const MODE = process.argv[3] || 'write';

const items = JSON.parse(readFileSync(SRC, 'utf8'));

function q(v) { return JSON.stringify(String(v ?? '')); }

function classifyIt(it) {
  return classify(it.qtitle || '', it.qtitle || '', it.text || '');
}

function buildBase() {
  const byCat = {};
  let written = 0;
  for (const it of items) {
    const title = (it.qtitle || '').trim() || ('回答-' + it.aid);
    const cat = classifyIt(it);
    byCat[cat] = (byCat[cat] || 0) + 1;
    const dd = join(ROOT, cat);
    mkdirSync(dd, { recursive: true });
    const fname = `${sanitize(title.slice(0, 60))}_${it.aid}.md`;
    const url = it.url || `https://www.zhihu.com/question/${it.qid}/answer/${it.aid}`;
    const head = [
      '---',
      `title: ${q(title)}`,
      'type: 回答',
      `author: ${q(it.author || '')}`,
      `url: ${q(url)}`,
      `question: ${q(it.qid || '')}`,
      `votes: ${it.vote || 0}`,
      `comments: ${it.cmt || 0}`,
      `created: ${it.created || 0}`,
      `category: ${q(cat)}`,
      `aid: ${it.aid}`,
      '---',
      '',
      `# ${title}`,
      '',
      `> 来自你关注的问题 · 作者 ${it.author || '未知'} · 赞同 ${it.vote || 0} · 评论 ${it.cmt || 0} · [原文链接](${url})`,
      '',
      '## 正文',
      '',
      it.text || '（正文暂缺）',
      '',
      '<!-- 深度分析待后续生成 -->',
      '',
    ].join('\n');
    writeFileSync(join(dd, fname), head, 'utf8');
    written++;
  }
  return { written, byCat };
}

if (MODE === 'count') {
  const byCat = {};
  for (const it of items) {
    const c = classifyIt(it);
    byCat[c] = (byCat[c] || 0) + 1;
  }
  console.log(JSON.stringify({ total: items.length, byCat }, null, 1));
} else if (MODE === 'write') {
  console.log(JSON.stringify(buildBase(), null, 1));
} else {
  console.error('unknown mode', MODE);
}