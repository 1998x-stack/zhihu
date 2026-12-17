// Prepare per-article work files + batch manifests for the deep-analysis pass.
// Input: raw/articles_filtered.json  Output: tmp/analysis_work/<aid>.txt (readable,
// short lines), tmp/analysis_batches/batch_XX.json (manifest), and concatenated
// tmp/analysis_batches/batch_XX_input.txt for single-read agent ingestion.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = '/Users/x/Desktop/projects/zhihu-follow';
const items = JSON.parse(readFileSync(join(ROOT, 'raw/articles_filtered.json'), 'utf8'));

const WORK = join(ROOT, 'tmp/analysis_work');
const BATCHES = join(ROOT, 'tmp/analysis_batches');
mkdirSync(WORK, { recursive: true });
mkdirSync(BATCHES, { recursive: true });

// clean old work files
for (const f of readdirSync(WORK)) try { require('node:fs').unlinkSync(join(WORK, f)); } catch (e) {}
for (const f of readdirSync(BATCHES)) if (f !== '.gitkeep') try { require('node:fs').unlinkSync(join(BATCHES, f)); } catch (e) {}

function wrap(text, width = 88) {
  const lines = [];
  const paras = String(text || '').split('\n');
  for (const p of paras) {
    const trimmed = p.trim();
    if (!trimmed) { lines.push(''); continue; }
    let cur = '';
    for (const ch of trimmed) {
      if (cur.length >= width) { lines.push(cur); cur = ''; }
      cur += ch;
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

// item -> work file
for (const a of items) {
  const head = [
    `标题：${a.qtitle}`,
    `链接：${a.url}`,
    `作者：${a.author}`,
    `赞同：${a.vote}  评论：${a.cmt}`,
    '',
    '===== 正文 =====',
  ].join('\n');
  const body = wrap(a.text).join('\n');
  writeFileSync(join(WORK, a.aid + '.txt'), head + '\n' + body + '\n', 'utf8');
}

// batches: group by qid so answers to the same question stay together
const byQ = new Map();
for (const a of items) {
  if (!byQ.has(a.qid)) byQ.set(a.qid, []);
  byQ.get(a.qid).push(a);
}
const groups = [...byQ.values()];
const BATCH_SIZE = 120;
const batches = [];
let cur = [];
for (const g of groups) {
  if (cur.length + g.length > BATCH_SIZE && cur.length) { batches.push(cur); cur = []; }
  cur.push(...g);
}
if (cur.length) batches.push(cur);

const idxFiles = [];
batches.forEach((b, i) => {
  const bn = String(i).padStart(2, '0');
  const itemsMeta = b.map((a) => ({ aid: a.aid, title: a.qtitle, url: a.url }));
  writeFileSync(join(BATCHES, `batch_${bn}.json`), JSON.stringify({ index: i, items: itemsMeta }), 'utf8');
  // input text file for fast agent ingestion
  const inTxt = b
    .map((a) => {
      return `===== 答案 ${a.aid} =====\n标题 ${a.qtitle}\n链接 ${a.url}\n作者 ${a.author}\n赞同 ${a.vote} 评论 ${a.cmt}\n\n${wrap(a.text, 88).join('\n')}\n`;
    })
    .join('\n');
  writeFileSync(join(BATCHES, `batch_${bn}_input.txt`), inTxt, 'utf8');
  idxFiles.push(bn);
});
console.log(JSON.stringify({ items: items.length, batches: batches.length, batchSize: BATCH_SIZE, uniqueQuestions: groups.length }));