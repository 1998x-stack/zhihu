// Merge per-batch analysis result JSONs into the article md files.
// For each article: append a ## 深度分析 section (摘要/核心观点/深层解读), and if the
// analysis category differs from the current folder, relocate the file into that
// category folder (updating its YAML `category`). Unknown/typo categories -> 综合与人情.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, renameSync, existsSync, unlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = '/Users/x/Desktop/projects/zhihu-follow';
const RESULTS_DIR = join(ROOT, 'tmp/analysis_results');
const TOPUP_DIR = join(ROOT, 'tmp/topup_results');
const CATMAP = {
  '综合与人情': '综合与人情', '其他': '综合与人情', '综合': '综合与人情',
  'AI与人工智能': 'AI与人工智能', '编程与计算机': '编程与计算机', '数学与理论': '数学与理论',
  '硬件与芯片': '硬件与芯片', '硬件与工程': '硬件与芯片', '教育与升学': '教育与升学',
  '职场与就业': '职场与就业', '情感与两性': '情感与两性', '家庭与亲子': '家庭与亲子',
  '心理与情绪': '心理与情绪', '人生感悟与成长': '人生感悟与成长', '历史与人物': '历史与人物',
  '影视与书籍': '影视与书籍', '时事与社会': '时事与社会', '健康与医疗': '健康与医疗',
  '军事与武学': '军事与武学', '财经与投资': '财经与投资', '司法与法治': '司法与法治',
};

const knownCats = new Set(Object.keys(CATMAP));
function resolveCat(c) {
  const k = String(c || '').trim();
  if (knownCats.has(k)) return CATMAP[k];
  return '综合与人情'; // fallback
}

// aid -> md path (scan all folders)
const byAid = new Map();
for (const d of readdirSync(ROOT)) {
  if (d.startsWith('.') || d.startsWith('tmp')) continue;
  const dd = join(ROOT, d);
  let entries;
  try { entries = readdirSync(dd); } catch (e) { continue; }
  for (const fn of entries) {
    if (!fn.endsWith('.md')) continue;
    const m = fn.match(/_(\d{6,})\.md$/);
    const aid = m ? m[1] : fn;
    if (byAid.has(aid)) continue; // keep first
    byAid.set(aid, { folder: d, fn });
  }
}

function findJson(dir) {
  const out = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...findJson(p));
    else if (f.endsWith('.json')) out.push(p);
  }
  return out;
}

let analyzed = 0, moved = 0, noFile = 0, skippedDup = 0;
let resultFiles = existsSync(RESULTS_DIR) ? findJson(RESULTS_DIR) : [];
if (existsSync(TOPUP_DIR)) resultFiles.push(...findJson(TOPUP_DIR));
const RETRY_DIR = join(ROOT, 'tmp/topup/retry_results');
if (existsSync(RETRY_DIR)) resultFiles.push(...findJson(RETRY_DIR));
let badJson = [];
for (const rf of resultFiles) {
  let obj;
  try { obj = JSON.parse(readFileSync(rf, 'utf8')); }
  catch (e) { badJson.push(rf); continue; }
  const items = Array.isArray(obj.items) ? obj.items
    : (Array.isArray(obj.answers) ? obj.answers
    : (Array.isArray(obj.results) ? obj.results : []));
  for (const it of items) {
    const aid = String(it.aid || it.answer_id || it.id || '');
    const ent = byAid.get(aid);
    if (!ent) { noFile++; continue; }
    const src = join(ROOT, ent.folder, ent.fn);
    if (!existsSync(src)) { noFile++; continue; }
    let md = readFileSync(src, 'utf8');
    if (md.includes('## 深度分析')) { skippedDup++; continue; } // already analyzed
    const cat = resolveCat(it.category);
    const summary = String(it.summary || '').trim();
    const core = Array.isArray(it.core) ? it.core : [];
    const deep = Array.isArray(it.deep) ? it.deep : [];
    if (!summary && core.length === 0) continue;
    let block = `## 深度分析
**一句话摘要**：${summary}
**核心观点**：
${core.map((c) => `- ${c}`).join('\n')}
**深层解读**：
${deep.map((c) => `- ${c}`).join('\n')}
`;
    // update YAML category if present
    md = md.replace(/^(category:\s*).*$/m, `category: ${cat}`);
    // strip pending marker
    md = md.split('<!-- 深度分析待后续生成 -->').join('');
    // append analysis section
    md = md.trimEnd() + '\n\n' + block;
    // destination folder
    const dstDir = join(ROOT, cat);
    if (!existsSync(dstDir)) mkdirSync(dstDir, { recursive: true });
    const base = ent.fn.replace(/\.md$/, '') + '.md'; // keep same filename
    const dst = join(dstDir, base);
    writeFileSync(dst, md, 'utf8');
    if (dst !== src) { // remove old place if it still has no analysis and is base file
      try {
        const old = readFileSync(src, 'utf8');
        if (old.includes('深度分析待后续生成')) unlinkSync(src);
      } catch (e) {}
      moved++;
    }
    analyzed++;
  }
}
console.log(JSON.stringify({ files: resultFiles.length, analyzed, relocated: moved, skippedDup, noFile, badJson }));