// Merge deep-analysis blocks from tmp/analyses/<aid>.txt into the matching
// article md files. Builds an aid->file map by scanning category folders once.
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = '/Users/x/Desktop/projects/zhihu-follow';
const ANA_DIR = join(ROOT, 'tmp/analyses');
const PENDING_MARK = '<!-- 深度分析待后续生成 -->';
const HEADING = '## 深度分析';

const cats = readdirSync(ROOT).filter((d) => {
  if (d.startsWith('.')) return false;
  try { return readdirSync(join(ROOT, d)).some((f) => f.endsWith('.md')); } catch (e) { return false; }
});

// aid -> file path
const byAid = new Map();
for (const cat of cats) {
  for (const fn of readdirSync(join(ROOT, cat))) {
    if (!fn.endsWith('.md')) continue;
    const m = fn.match(/_(\d{6,})\.md$/);
    byAid.set(m ? m[1] : fn, join(ROOT, cat, fn));
  }
}

let merged = 0, notFound = 0;
if (existsSync(ANA_DIR)) {
  for (const f of readdirSync(ANA_DIR).filter((x) => x.endsWith('.txt'))) {
    const aid = f.slice(0, -4);
    const block = readFileSync(join(ANA_DIR, f), 'utf8').trim();
    if (!block) continue;
    const target = byAid.get(aid);
    if (!target) { notFound++; continue; }
    let md = readFileSync(target, 'utf8');
    if (md.includes(HEADING)) continue; // already analyzed
    md = md.split(PENDING_MARK).join('') + '\n' + HEADING + '\n\n' + block + '\n';
    writeFileSync(target, md, 'utf8');
    merged++;
  }
}
console.log(JSON.stringify({ merged, notFound, analyzedFiles: [...byAid.keys()].length }));