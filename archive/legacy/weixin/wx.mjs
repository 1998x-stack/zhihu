#!/usr/bin/env node
/**
 * wx.mjs — WeChat 公众号(躬行客)文章抓取 driver (CDP, 复用知乎 drive.mjs 同套逻辑)。
 * Phases: probe / links / content / stats
 * Usage: BH_WS=... node wx.mjs <phase> [homepageIdx]
 */
import { writeFileSync, readFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const WS_URL = process.env.BH_WS
if (!WS_URL) { console.error('set BH_WS'); process.exit(2) }

const HOMEPAGES = [
  { hid: '6',  url: 'http://mp.weixin.qq.com/mp/homepage?__biz=MzU3ODE0MzQ1OA==&hid=6&sn=a96f9c470ef990bb374d6ff76ffd0f00&scene=18#wechat_redirect' },
  { hid: '8',  url: 'http://mp.weixin.qq.com/mp/homepage?__biz=MzU3ODE0MzQ1OA==&hid=8&sn=1770ba4c2c1a3e3093d88efbc5d93672&scene=18#wechat_redirect' },
  { hid: '10', url: 'http://mp.weixin.qq.com/mp/homepage?__biz=MzU3ODE0MzQ1OA==&hid=10&sn=b13a6cb94a22c2a9e41e72dc49d537f3&scene=18#wechat_redirect' },
  { hid: '11', url: 'http://mp.weixin.qq.com/mp/homepage?__biz=MzU3ODE0MzQ1OA==&hid=11&sn=beab6a9cfad0f1e06e3be71781dd9cfc&scene=18#wechat_redirect' },
  { hid: '12', url: 'http://mp.weixin.qq.com/mp/homepage?__biz=MzU3ODE0MzQ1OA==&hid=12&sn=e3ac86bc59b481f22f7a4fd224b1bbaf&scene=18#wechat_redirect' },
]

const ws = new WebSocket(WS_URL)
let nextId = 1
const pending = new Map()
function cmd(method, params = {}, sid) { const id = nextId++; return new Promise((res, rej) => { pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) })) }) }
ws.onmessage = (ev) => { let m; try { m = JSON.parse(String(ev.data)) } catch { return }; if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) } }
async function ev(expression, sid) { const r = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sid); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || String(r.exceptionDetails.text || 'js')); return r.result.value }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const WORKTAB_FILE = join(ROOT, 'links/worktab_target.json')
let sessionId
async function getWorkTab() {
  const targets = ((await cmd('Target.getTargets')).targetInfos) || []
  let saved = null
  try { saved = JSON.parse(readFileSync(WORKTAB_FILE, 'utf8')).targetId } catch {}
  let tab = targets.find((t) => t.type === 'page' && t.targetId === saved)
  if (!tab) {
    const any = targets.find((t) => t.type === 'page')
    const ti = await cmd('Target.getTargetInfo', { targetId: any.targetId })
    const bctx = ((ti.targetInfo) || {}).browserContextId
    const created = await cmd('Target.createTarget', { url: 'about:blank', browserContextId: bctx, background: true })
    writeFileSync(WORKTAB_FILE, JSON.stringify({ targetId: created.targetId, at: Date.now() }))
    tab = created
    console.log('  [worktab] CREATED new persistent work tab', (tab.targetId || '').slice(0, 22))
  } else {
    console.log('  [worktab] reusing persistent work tab', (tab.targetId || '').slice(0, 22))
  }
  return tab
}
async function connect(landing) {
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  const tab = await getWorkTab()
  const { sessionId: sid } = await cmd('Target.attachToTarget', { targetId: tab.targetId, flatten: true })
  sessionId = sid
  await cmd('Network.enable', {}, sid); await cmd('Page.enable', {}, sid)
  if (landing && landing !== 'about:blank') await nav(landing)
}
async function nav(url) {
  await cmd('Page.navigate', { url }, sessionId)
  await sleep(5000)
}
// 等待文章正文就绪；若微信弹「去验证/完成验证」则自动点击；若被导航到验证页则重新回到文章页
async function waitForArticle(artUrl) {
  for (let w = 0; w < 16; w++) {
    let r
    try {
      r = await ev(`(() => {
        const C = document.querySelector('#js_content') || document.querySelector('.rich_media_content');
        if (C) return { ok: 1, u: location.href };
        const v = [...document.querySelectorAll('a,button,span,div')].find(e => {
          const t = (e.textContent || '').trim();
          return t.length > 0 && t.length <= 22 && /(去验证|完成验证|点击继续|验证)/.test(t) && e.children.length <= 2;
        });
        if (v) { try { v.click() } catch {} return { v: 1, t: (v.textContent || '').trim().slice(0, 14) } }
        return { ok: 0, u: location.href };
      })()`, sessionId)
    } catch { r = { ok: 0 } }
    if (r && r.ok) { await sleep(400); return true }
    if (r && r.v) { console.log('    [verify] clicked:', r.t); await sleep(2600); continue }
    if (r && r.u && artUrl && !r.u.includes('/s?')) { await cmd('Page.navigate', { url: artUrl }, sessionId); await sleep(2600); continue }
    await sleep(1400)
  }
  return false
}

const phase = process.argv[2] || 'probe'
const idx = parseInt(process.argv[3] || '0', 10)

async function probe() {
  const hp = HOMEPAGES[idx]
  await connect(hp.url)
  const d = await ev(`(() => ({
    u: location.href,
    title: document.title,
    text: document.body.innerText.slice(0, 400),
    mids: [...document.querySelectorAll('a')].map(a=>a.href||'').filter(h => /mid=/.test(h)),
    appmsg: [...document.querySelectorAll('a')].map(a=>a.href||'').filter(h => /appmsg|getappmsgext/.test(h)).length,
    listElems: {
      weui: document.querySelectorAll('.weui_media_box').length,
      article: document.querySelectorAll('.mp_article_list, .js_article_list').length,
      li: document.querySelectorAll('li a').length,
    },
  }))()`, sessionId)
  console.log(JSON.stringify(d, null, 1).slice(0, 1400))
  // try profile_ext getmsg JSON api
  const bizEnc = encodeURIComponent('MzU3ODE0MzQ1OA==')
  const r = await ev(`(async()=>{
    const urls=[${JSON.stringify(`https://mp.weixin.qq.com/mp/profile_ext?action=getmsg&__biz=${bizEnc}&f=json&offset=0&count=5&is_ok=1&scene=`)},${JSON.stringify(`http://mp.weixin.qq.com/mp/homepage?__biz=${bizEnc}&hid=${hp.hid}&sn=${hp.url.split('sn=')[1].split('&')[0]}`)}];
    const out=[];
    for(const u of urls){ try{ const R=await fetch(u,{credentials:'include',headers:{'Referer':'https://mp.weixin.qq.com/'}}); const T=await R.text(); out.push({u:u.slice(0,60),st:R.status,head:T.slice(0,200)});}catch(e){out.push({u:u.slice(0,60),err:String(e)})} }
    return JSON.stringify(out);
  })()`, sessionId)
  console.log('API PROBES:', r && r.slice(0, 1200))
  process.exit(0)
}

async function main() {
  if (phase === 'probe') return probe()
  if (phase === 'probe2') return probe2()
  if (phase === 'scan') return scanAll()
  if (phase === 'links') return cmdLinks()
  if (phase === 'content') return cmdContent()
  if (phase === 'solve') return cmdSolve()
  console.log('unknown phase', phase)
  process.exit(1)
}
main().catch((e) => { console.error('FATAL', e.message); process.exit(1) })
async function probe2() {
  const hp = HOMEPAGES[idx]
  await connect(hp.url)
  // look for load-more mechanisms + scroll to bottom repeatedly
  const before = await ev(`(() => ({
    mids: [...document.querySelectorAll('a')].map(a=>a.href||'').filter(h=>/mid=/.test(h)),
    moreBtns: [...document.querySelectorAll('a,div,button,p,span')].filter(e=>/\b(更多|查看更多|加载更多|查看历史|全部)\b/.test((e.textContent||'').trim())).slice(0,10).map(e=>(e.tagName+':'+(e.textContent||'').trim().slice(0,20))),
    htmlSnippet: document.body.innerHTML.slice(0, 300),
  }))()`, sessionId)
  console.log('BEFORE mids:', before.mids.length, '| moreBtns:', JSON.stringify(before.moreBtns))
  // try clicking 查看更多 if exists
  const clicked = await ev(`(() => {
    const el=[...document.querySelectorAll('a,button,span,p,div')].find(e=>/查看更多|加载更多/i.test((e.textContent||'')) );
    if(el){ el.click(); return 'clicked:'+el.textContent.trim().slice(0,20) }
    return 'none'
  })()`, sessionId).catch(e=>'err')
  await sleep(2500)
  const mids2 = await ev(`([...document.querySelectorAll('a')].map(a=>a.href||'').filter(h=>/mid=/.test(h))).length`, sessionId)
  console.log('after click:', clicked, '| mids now:', mids2)
  // scroll-loop 8x
  for (let i = 0; i < 8; i++) {
    await ev(`(async()=>{ for(let i=0;i<40;i++){ window.scrollBy(0, 800); await new Promise(r=>setTimeout(r,120)); } return true })()`, sessionId).catch(()=>{})
    const c = await ev(`([...document.querySelectorAll('a')].map(a=>a.href||'').filter(h=>/mid=/.test(h))).length`, sessionId).catch(()=>0)
    console.log('scroll', i, 'mids', c)
    if (i > 1) break
  }
  process.exit(0)
}

async function scanAll() {
  await connect('about:blank')
  const biz = 'MzU3ODE0MzQ1OA=='
  for (let i = 0; i < HOMEPAGES.length; i++) {
    const hp = HOMEPAGES[i]
    await nav(hp.url)
    const info = await ev(`(() => {
      const as=[...document.querySelectorAll('a')].map(a=>({h:a.href, t:(a.textContent||'').trim()})).filter(x=>/mid=/.test(x.h));
      // try to find album id in page js
      const album = document.body.innerHTML.match(/album_id["'=: ]+(\d+)/);
      const biz = (document.body.innerHTML.match(/__biz.?=.?["']([^"']+)["']/)||[])[1]||'';
      return { n: as.length, album: album?album[1]:null, biz, first5: as.slice(0,5).map(x=>(x.t.slice(0,24)+'|'+x.h.split('mid=')[1].split('&')[0])) };
    })()`, sessionId)
    console.log('HID', hp.hid, JSON.stringify(info).slice(0, 700))
  }
  // try getalbum api with an album id if found anywhere
  const r = await ev(`(async()=>{
    const u='https://mp.weixin.qq.com/mp/appmsgalbum?action=getalbum&count=20&begin_msgid=0&begin_itemidx=0&is_ok=1&scene=6&__biz='+encodeURIComponent('MzU3ODE0MzQ1OA==')+'&album_id=2570721821572161536';
    try{ const R=await fetch(u,{credentials:'include'}); const T=await R.text(); return T.slice(0,300); }catch(e){ return 'ERR '+e }
  })()`, sessionId)
  console.log('getalbum sample:', String(r).slice(0,300))
  process.exit(0)
}

// ================= Phase: links =================
async function cmdLinks() {
  await connect('about:blank')
  const out = {}
  for (const hp of HOMEPAGES) {
    await nav(hp.url)
    await sleep(2500)
    const as = await ev(`([...document.querySelectorAll('a')].map(a=>({t:(a.textContent||'').replace(/\\s+/g,' ').trim(), h:a.href})).filter(x=>/mid=/.test(x.h)&&x.t))`, sessionId)
    const seen = new Set(); const clean = []
    for (const it of as) { if (!seen.has(it.h)) { seen.add(it.h); clean.push(it) } }
    out[hp.hid] = clean
    console.log('hid', hp.hid, '->', clean.length, 'articles')
  }
  writeFileSync(join(ROOT, 'links/links.json'), JSON.stringify(out, null, 2))
  console.log('saved links/links.json')
  process.exit(0)
}

// ---- Phase: content (resumable) ----
function wxHtml2md(html) {
  let s = String(html || '')
  // remove scripts/styles
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  // images first: data-src or src
  s = s.replace(/<img[^>]*?(?:data-src|src)\s*=\s*["']([^"']+)["'][^>]*>/gi, (m, u) => `[![图](${esc2(u)})]`)
  s = s.replace(/<img[^>]*>/gi, '')
  // headings
  s = s.replace(/<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi, (m, tag, inner) => `${'#'.repeat(+tag[1])} ${cleanInline(inner)}`)
  // hr
  s = s.replace(/<(hr)[^>]*>/gi, '\n---\n')
  // blockquote
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (m, inner) => `\n> ${inner.replace(/<br\s*\/?>/gi, '\n> ').replace(/<\/?[^>]+>/g, '')}\n`)
  // lists
  s = s.replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (m, inner) => '\n' + inner.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (m2, li) => `- ${li.replace(/<\/?[^>]+>/g, '').trim()}\n`))
  s = s.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (m, inner) => {
    let n = 1; return '\n' + inner.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (m2, li) => `${n++}. ${li.replace(/<\/?[^>]+>/g, '').trim()}\n`)
  })
  // bold/italic/inline-code
  s = s.replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, (m, x) => `**${cleanInline(x)}**`)
  s = s.replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, (m, x) => `**${cleanInline(x)}**`)
  s = s.replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, (m, x) => `*${cleanInline(x)}*`)
  // paragraphs/sub-blocks: unwrap section/span/div but preserve newlines
  s = s.replace(/<section[^>]*>([\s\S]*?)<\/section>/gi, (m, x) => x)
  s = s.replace(/<span[^>]*>([\s\S]*?)<\/span>/gi, (m, x) => x)
  s = s.replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<\/p>/gi, '\n\n')
  s = s.replace(/<p[^>]*>/gi, '')
  s = s.replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, u, x) => {
    const txt = cleanInline(x); if (!txt) return ''; return txt.startsWith('http') ? `[${txt}](${esc2(u)})` : `[${txt}](${esc2(u)})`
  })
  s = s.replace(/<[^>]+>/g, '')
  // cleanup blank floods
  s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
  return s.trim()
  function clean(x) { return cleanInline(x) }
  function cleanInline(x) { return String(x).replace(/<[^>]+>/g, '').trim() }
  function esc2(u) { return String(u).replace(/"/g, '&quot;').replace(/\(/g, '%28').replace(/\)/g, '%29') }
}

async function cmdContent() {
  await connect('https://mp.weixin.qq.com/')
  const links = JSON.parse(readFileSync(join(ROOT, 'links/links.json'), 'utf8'))
  const PROG = join(ROOT, 'links/content_progress.json')
  const prog = (() => { try { return JSON.parse(readFileSync(PROG, 'utf8')) } catch { return {} } })()
  const only = process.env.ONLY_HID || 'all'
  let failures = []
  for (const hp of HOMEPAGES) {
    if (only !== 'all' && only !== hp.hid) continue
    const list = links[hp.hid] || []
    console.log(`hid ${hp.hid}: ${list.length} to fetch`)
    for (let i = 0; i < list.length; i++) {
      const art = list[i]
      const key = `${hp.hid}|${art.h}`
      if (prog[key]) continue
      await nav(art.h)
      const loaded = await waitForArticle(art.h)
      if (!loaded) { console.log('  FAIL(no content)', hp.hid, art.t.slice(0, 30), '| page:', (await ev('location.href', sessionId).catch(() => ''))); failures.push({ hid: hp.hid, t: art.t, h: art.h }); continue }
      let data = null
      try {
        const r = await ev(`(() => {
            const C=document.querySelector('#js_content')||document.querySelector('.rich_media_content');
            const title=(document.querySelector('#activity-name')||document.querySelector('.rich_media_title')||{}).textContent||'';
            const author=(document.querySelector('#js_author_name')||document.querySelector('.rich_media_meta_link')||{}) .textContent||'';
            const dt=((document.querySelector('#publish_time')||{}).textContent||'').trim();
            return { ok:1, title:(title||'').trim(), author:(author||'').trim(), dt, html: C?C.innerHTML:'', url: location.href };
        })()`, sessionId)
        data = r
      } catch {}
      if (!data) { console.log('  FAIL', hp.hid, art.t.slice(0, 30)); failures.push({ hid: hp.hid, t: art.t, h: art.h }); continue }
      const md = wxHtml2md(data.html)
      const safe = (data.title || art.t || '未命名').replace(/[\\/:*?"<>|#]/g, '-').slice(0, 60)
      const dir = join(ROOT, 'wx_body', hp.hid)
      mkdirSync(dir, { recursive: true })
      const fname = join(dir, `${String(i + 1).padStart(3, '0')}_${safe}.md`)
      writeFileSync(fname, `---\ntitle: ${(data.title||'').replace(/\n/g,' ')}\nauthor: ${(data.author||'')}\npublish: ${data.dt}\nhid: ${hp.hid}\nurl: ${data.url}\n---\n\n${md}\n`, 'utf8')
      prog[key] = { fname, title: data.title.slice(0,80) }
      if ((i + 1) % 5 === 0) console.log('  hid', hp.hid, i + 1, '/', list.length, 'done')
      writeFileSync(PROG, JSON.stringify(prog, null, 1))
      await sleep(500)
    }
  }
  writeFileSync(join(ROOT, 'links/content_progress.json'), JSON.stringify(prog, null, 1))
  console.log('DONE. failures:', failures.length, JSON.stringify(failures.slice(0, 8)).slice(0, 400))
  process.exit(0)
}

// ---- Phase: solve (人工辅助过滑块，补剩余被抓验证码拦住的篇目) ----
async function cmdSolve() {
  await connect('about:blank')
  let wt = null
  try { wt = JSON.parse(readFileSync(WORKTAB_FILE, 'utf8')).targetId } catch {}
  const targets = ((await cmd('Target.getTargets')).targetInfos) || []
  const tab = targets.find((t) => t.type === 'page' && t.targetId === wt) || targets.find((t) => t.type === 'page')
  await cmd('Target.activateTarget', { targetId: tab.targetId }).catch(() => {})
  console.log('  [solve] visible tab:', (tab.targetId || '').slice(0, 22))

  const links = JSON.parse(readFileSync(join(ROOT, 'links/links.json'), 'utf8'))
  const PROG = join(ROOT, 'links/content_progress.json')
  const prog = (() => { try { return JSON.parse(readFileSync(PROG, 'utf8')) } catch { return {} } })()
  let jobs = []
  for (const hp of HOMEPAGES) for (const a of links[hp.hid]) if (!prog[hp.hid + '|' + a.h]) jobs.push({ hid: hp.hid, ...a })
  console.log('  [solve] pending:', jobs.length)
  let done = []
  for (let j = 0; j < jobs.length; j++) {
    const art = jobs[j]
    try { await cmd('Page.navigate', { url: art.h }, sessionId) } catch {}
    const deadline = Date.now() + 150000
    let got = null
    while (Date.now() < deadline) {
      let r
      try {
        r = await ev(`(() => {
          const C = document.querySelector('#js_content') || document.querySelector('.rich_media_content');
          if (C) return { ok: 1, u: location.href };
          const v = [...document.querySelectorAll('a,button,span,div')].find(e => {
            const t = (e.textContent || '').trim();
            return t.length > 0 && t.length <= 22 && /(去验证|完成验证|点击继续)/.test(t) && e.children.length <= 2;
          });
          if (v) { try { v.click() } catch {} return { v: 1 } }
          return { ok: 0, u: location.href };
        })()`, sessionId)
      } catch { r = { ok: 0 } }
      if (r && r.ok) {
        try {
          const x = await ev(`(() => {
            const C = document.querySelector('#js_content');
            const t = (document.querySelector('#activity-name') || {}).textContent || '';
            const a = (document.querySelector('#js_author_name') || {}).textContent || '';
            const d = ((document.querySelector('#publish_time') || {}).textContent || '').trim();
            return { title: (t || '').trim(), author: (a || '').trim(), dt: d, html: C ? C.innerHTML : '', u: location.href };
          })()`, sessionId)
          got = x
        } catch {}
        break
      }
      if (r && r.v && Date.now() % 3 === 0) console.log('    [solve] 已点去验证,等待你拖滑块…')
      await sleep(2000)
    }
    if (got) {
      const md = wxHtml2md(got.html)
      const safe = (got.title || art.t || '未命名').replace(/[\\/:*?"<>|#]/g, '-').slice(0, 60)
      const dir = join(ROOT, 'wx_body', art.hid)
      mkdirSync(dir, { recursive: true })
      const idxInAlbum = (links[art.hid] || []).findIndex((x) => x.h === art.h)
      const n = (idxInAlbum >= 0 ? idxInAlbum : 999) + 1
      writeFileSync(join(dir, `${String(n).padStart(3, '0')}_${safe}.md`), `---\ntitle: ${got.title.replace(/\n/g, ' ')}\nauthor: ${got.author}\npublish: ${got.dt}\nhid: ${art.hid}\nurl: ${got.u}\n---\n\n${md}\n`, 'utf8')
      prog[art.hid + '|' + art.h] = { fname: safe, title: got.title.slice(0, 80) }
      writeFileSync(PROG, JSON.stringify(prog, null, 1))
      done.push(got.title.slice(0, 30))
      console.log('  [solve] got:', got.title.slice(0, 40))
    } else {
      console.log('  [solve] STILL BLOCKED:', art.t.slice(0, 30))
    }
    await sleep(1500)
  }
  console.log('  [solve] done:', done.length, '/', jobs.length)
  process.exit(0)
}
