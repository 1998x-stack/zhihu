// Deduplicate article md files: for any aid present in more than one file,
// keep the canonical one (prefer analyzed, then folder == yaml category, then more content)
// and delete the rest. Run AFTER the final analysis merge.
import { readFileSync, writeFileSync, readdirSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = '/Users/x/Desktop/projects/zhihu-follow';

const foldersByAidCache = new Map();
function foldersByAid(aid) { if (!foldersByAidCache.has(aid)) foldersByAidCache.set(aid, []); return foldersByAidCache.get(aid); }

const mdByAid = new Map(); // aid -> [{folder, fn, analyzed, matchesCat, size}]
for (const d of readdirSync(ROOT)) {
  if (d.startsWith('.') || d.startsWith('tmp')) continue;
  const dd = join(ROOT, d);
  let names;
  try { names = readdirSync(dd); } catch (e) { continue; }
  for (const fn of names) {
    if (!fn.endsWith('.md')) continue;
    const aid = fn.match(/[_-](\d{6,})\.md$/)?.[1] || fn;
    const md = readFileSync(join(dd, fn), 'utf8');
    const cat = md.match(/^category:\s*(.*)$/m)?.[1]?.trim() || '';
    foldersByAid(aid).push({
      folder: d, fn,
      analyzed: md.includes('## 深度分析'),
      matchesCat: cat === d,
      size: md.length,
    });
  }
}

let deleted = 0, kept = 0;
for (const [aid, list] of foldersByAidCache) {
  if (list.length <= 1) continue;
  // rank: analyzed desc, matchesCat desc, size desc
  list.sort((a, b) =>
    (b.analyzed - a.analyzed) || (b.matchesCat - a.matchesCat) || (b.size - a.size));
  const keep = list[0];
  for (const f of list.slice(1)) {
    const p = join(ROOT, f.folder, f.fn);
    if (existsSync(p)) { unlinkSync(p); deleted++; }
  }
  kept++;
}
console.log(JSON.stringify({ duplicateAidsKept: kept, filesDeleted: deleted }));