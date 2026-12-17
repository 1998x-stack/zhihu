# Phase B — 收集该用户收藏夹的全部条目（链接清单）。
# 来源：公开收藏夹 我的收藏(706964823, ~2298) + 学习方法(255532412, ~184)
# 输出：_work/collections_items.jsonl（去重、断点续跑）
import json, os, time

COLLECTIONS = [('my', '706964823', 2298), ('method', '255532412', 184)]
WORK = '/Users/x/Desktop/projects/xieming-zhihu/_work'
OUT = WORK + '/collections_items.jsonl'
PROG = WORK + '/collect_progress.json'
PAGE_GAP = 0.26

def page_fetch(cid, offset):
    expr = (
        "(async () => {"
        " const r = await fetch('https://www.zhihu.com/api/v4/collections/" + cid +
        "/items?limit=20&offset=" + str(offset) + "', {credentials:'include', headers:{'x-requested-with':'fetch'}});"
        " let j=null; try{j=await r.json()}catch(e){}"
        " if(!j || !Array.isArray(j.data)) return JSON.stringify({err:String(r.status)});"
        " const out=[]; for(const it of j.data){ const c=it.content||{};"
        "   out.push({key:(c.type||'')+':'+(c.id||''), type:c.type||'', id:(c.id||''), "
        "     title:(c.title||'').slice(0,240), qtitle:(c.question&&c.question.title||'').slice(0,240),"
        "     author:(c.author&&c.author.name)||'', url:c.url||'', qid:(c.question&&c.question.id||0), "
        "     votes:(c.voteup_count||0), excerpt:(c.excerpt||'').slice(0,300), avc:(c.answer_type||'')});"
        " }"
        " return JSON.stringify({err:'', isEnd:!!(j.paging&&j.paging.is_end), rows:out});"
        "})()"
    )
    raw = js(expr)
    return json.loads(raw)

def main():
    seen = set()
    lines = []
    if os.path.exists(OUT):
        for ln in open(OUT, encoding='utf-8'):
            ln = ln.strip()
            if not ln:
                continue
            r = json.loads(ln)
            seen.add(r['key'])
            lines.append(r)
    prog = {}
    if os.path.exists(PROG):
        prog = json.load(open(PROG, encoding='utf-8'))
    for cname, cid, expect in COLLECTIONS:
        offset = prog.get(cname + '_offset', 0)
        if prog.get(cname, True) is False:
            print(f"[{cname}] already done", flush=True)
            continue
        if offset:
            print(f"[{cname}] resume offset {offset}", flush=True)
        while True:
            rj = page_fetch(cid, offset)
            if rj.get('err'):
                print("api err", rj['err'], "offset", offset, flush=True)
                time.sleep(2)
                continue
            added = 0
            for row in rj.get('rows', []):
                k = row.get('key')
                if k in seen:
                    continue
                seen.add(k)
                lines.append({'key': k, 'coll': cname, 'c': row})
                added += 1
            with open(OUT, 'w', encoding='utf-8') as f:
                for ln in lines:
                    f.write(json.dumps(ln, ensure_ascii=False) + '\n')
            prog[cname + '_offset'] = offset + 20
            json.dump(prog, open(PROG, 'w', encoding='utf-8'))
            print(f"[{cname}] offset {offset} rows={len(rj.get('rows',[]))} new={added} total={len(seen)}", flush=True)
            if rj.get('isEnd') or offset >= expect:
                prog[cname] = False
                prog[cname + '_offset'] = -1
                json.dump(prog, open(PROG, 'w', encoding='utf-8'))
                break
            offset += 20
            time.sleep(PAGE_GAP)
        print(f"[{cname}] DONE (is_end)", flush=True)
    print("TOTAL unique items:", len(lines), flush=True)

main()