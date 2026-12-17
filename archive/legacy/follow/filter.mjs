// Zhihu follow harvest — offline filter/statistics step.
// Reads the raw browser-downloaded dataset, dedupes, applies the threshold
// (voteup>100 OR comment>20), and emits a normalized JSON plus basic stats.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname as pathDirname } from 'node:path';

const RAW = process.argv[2] || '/Users/x/Desktop/projects/zhihu-follow/raw/zhihu_articles_raw.json';
const OUT = process.argv[3] || '/Users/x/Desktop/projects/zhihu-follow/raw/articles_filtered.json';

const data = JSON.parse(readFileSync(RAW, 'utf8'));
const items = Array.isArray(data) ? data : (data.articles || data.data || []);

const seen = new Set();
const accepted = [];
let droppedNoText = 0;
let droppedBelowThreshold = 0;

for (const it of items) {
  const aid = String(it.aid || it.id || '');
  if (!aid || seen.has(aid)) continue;
  const vote = Number(it.vote ?? it.voteup_count ?? 0);
  const cmt = Number(it.cmt ?? it.comment_count ?? 0);
  if (!(vote > 100 || cmt > 20)) { droppedBelowThreshold++; continue; }
  if (!it.text || it.text.trim().length < 20) { droppedNoText++; continue; }
  seen.add(aid);
  accepted.push({
    aid,
    qid: String(it.qid ?? it.question_id ?? ''),
    qtitle: (it.qtitle ?? it.question?.title ?? '').trim(),
    author: (it.author ?? it.author_name ?? '').trim(),
    authorToken: (it.authorToken ?? it.author_url_token ?? '').trim(),
    vote,
    cmt,
    url: it.url || `https://www.zhihu.com/question/${it.qid}/answer/${aid}`,
    created: it.created || 0,
    updated: it.updated || 0,
    text: it.text ?? '',
  });
}

try { mkdirSync(pathDirname(OUT), { recursive: true }); } catch (e) {}
writeFileSync(OUT, JSON.stringify(accepted, null, 1), 'utf8');

const voteSum = accepted.reduce((s, a) => s + a.vote, 0);
console.log(JSON.stringify({
  inputRawItems: items.length,
  accepted: accepted.length,
  droppedBelowThreshold,
  droppedNoText,
  uniqueAids: seen.size,
  avgVote: accepted.length ? (voteSum / accepted.length).toFixed(1) : 0,
  topVote: accepted.length ? Math.max(...accepted.map((a) => a.vote)) : 0,
  output: OUT,
}, null, 2));