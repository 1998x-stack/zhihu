// Zhihu follow — rebuild index.csv from the actual category folders (authoritative)
// and write raw/category_counts.json from the real folder layout.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = '/Users/x/Desktop/projects/zhihu-follow';

function listCategories() {
  return readdirSync(ROOT).filter((d) => {
    if (d.startsWith('.') || d.startsWith('tmp')) return false;
    try { return readdirSync(join(ROOT, d)).some((f) => f.endsWith('.md')); } catch (e) { return false; }
  });
}

const cats = listCategories();
const rows = [];
const catCount = {};

for (const cat of cats) {
  const dd = join(ROOT, cat);
  let n = 0;
  for (const fn of readdirSync(dd)) {
    if (!fn.endsWith('.md')) continue;
    n++;
    const md = readFileSync(join(dd, fn), 'utf8');
    const grab = (k) => {
      const m = md.match(new RegExp('^' + k + ':\\s*(.*)$', 'm'));
      return m ? m[1].trim().replace(/^['"]|['"]$/g, '').replace(/^url\s+/, '').replace(/[\\]"/g, '') : '';
    };
    rows.push([grab('aid'), cat, grab('title'), grab('author'), grab('votes'), grab('comments'), grab('url'), grab('created')]);
  }
  catCount[cat] = n;
}

const csv = [['aid', 'category', 'qtitle', 'author', 'votes', 'comments', 'url', 'created']
  .join(','),
  ...rows.map((r) => r.map((c) => String(c).replace(/,/g, '，')).join(',')),
].join('\n') + '\n';
writeFileSync(join(ROOT, 'index.csv'), csv, 'utf8');
writeFileSync(join(ROOT, 'raw/category_counts.json'), JSON.stringify(catCount, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ categories: cats.length, files: rows.length, byCat: catCount }, null, 2));