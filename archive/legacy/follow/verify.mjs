// Verify the deliverable against the canonical filtered set.
// For each canonical aid: expected md in a category folder (its aid suffix),
// whether it has a 深度分析 section. Also list extra/unknown files in folders.
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = '/Users/x/Desktop/projects/zhihu-follow';
const canonical = JSON.parse(readFileSync(join(ROOT, 'raw/articles_filtered.json'), 'utf8'));
const canonicalAids = new Set(canonical.map((a) => String(a.aid)));

const cats = readdirSync(ROOT).filter((d) => {
  if (d.startsWith('.') || d.startsWith('tmp')) return false;
  try { return readdirSync(join(ROOT, d)).some((f) => f.endsWith('.md')); } catch (e) { return false; }
});

const seen = new Set();
let archived = 0, analyzed = 0, pending = 0;
let extras = [];
for (const cat of cats) {
  for (const fn of readdirSync(join(ROOT, cat))) {
    if (!fn.endsWith('.md')) continue;
    const m = fn.match(/_(\d{6,})\.md$/);
    const aid = m ? m[1] : null;
    if (aid && canonicalAids.has(aid)) {
      if (seen.has(aid + cat)) continue;
      seen.add(aid);
      archived++;
      const md = readFileSync(join(ROOT, cat, fn), 'utf8');
      if (md.includes('## 深度分析')) analyzed++;
      else if (md.includes('深度分析待后续生成') || true) pending++;
      continue;
    }
    extras.push({ cat, fn, aid });
  }
}

const result = {
  archived,
  analyzed,
  pendingBase: pending,
  missing: canonical.length - archived,
  extraFiles: extras.length,
  canonicalTotal: canonical.length,
};
// also include pending count properly (archived - analyzed)
result.pending = archived - analyzed;
console.log(JSON.stringify(result, null, 2));
if (extras.length) {
  console.log('--- first 30 extras ---');
  for (const e of extras.slice(0, 30)) console.log(e.cat, '/', e.fn);
}