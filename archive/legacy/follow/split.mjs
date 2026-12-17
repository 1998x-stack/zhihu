// Split filtered articles into batches for parallel subagent analysis.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SRC = process.argv[2] || '/Users/x/Desktop/projects/zhihu-follow/raw/articles_filtered.json';
const OUTDIR = process.argv[3] || '/Users/x/Desktop/projects/zhihu-follow/tmp/batches';
const BATCH = Number(process.argv[4] || 100);

const items = JSON.parse(readFileSync(SRC, 'utf8'));
mkdirSync(OUTDIR, { recursive: true });

const batches = [];
for (let i = 0; i < items.length; i += BATCH) batches.push(items.slice(i, i + BATCH));

batches.forEach((b, bi) => {
  writeFileSync(`${OUTDIR}/batch_${String(bi).padStart(2, '0')}.json`, JSON.stringify({ batchIndex: bi, items: b }, null, 1), 'utf8');
});
console.log(JSON.stringify({ items: items.length, batchSize: BATCH, batches: batches.length, out: OUTDIR }));