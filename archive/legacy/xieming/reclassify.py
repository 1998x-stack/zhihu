# 离线重分类：读取分类文件夹里所有 .md，重新按 classify.py 规则归类并移动文件。
# 用途：抽取阶段写盘后，可随时用改进后的分类器修正归档。
import os, re, json, shutil

ROOT = '/Users/x/Desktop/projects/xieming-zhihu'
WORK = ROOT + '/_work'

import importlib.util as _ilu
_S = _ilu.spec_from_file_location('clf', os.path.join(WORK, 'classify.py'))
_CLF = _ilu.module_from_spec(_S)
_S.loader.exec_module(_CLF)

def classify(title, excerpt, content):
    try:
        return _CLF.classify(title or '', excerpt or '', content or '')
    except Exception:
        return '综合'

def parse_fm(text):
    m = re.match(r'^---\n(.*?)\n---\n', text, re.S)
    fm = {}
    if m:
        for line in m.group(1).splitlines():
            if ':' in line:
                k, v = line.split(':', 1)
                k, v = k.strip(), v.strip()
                if v.startswith('"') and v.endswith('"'):
                    try:
                        v = json.loads(v)
                    except Exception:
                        v = v.strip('"')
                fm[k] = v
    return fm

def main():
    moved = 0
    for cat in sorted(os.listdir(ROOT)):
        ddir = os.path.join(ROOT, cat)
        if not os.path.isdir(ddir) or cat.startswith(('.', '_')) or cat in ('data', 'links', 'scripts'):
            continue
        for fn in sorted(os.listdir(ddir)):
            if not fn.endswith('.md'):
                continue
            p = os.path.join(ddir, fn)
            text = open(p, encoding='utf-8').read()
            fm = parse_fm(text)
            title = fm.get('title', '') or fn
            # body after frontmatter
            body = text.split('---', 2)[-1] if text.startswith('---') else text
            ncat = classify(title, fm.get('excerpt', ''), body)
            if ncat != cat:
                nd = os.path.join(ROOT, ncat)
                os.makedirs(nd, exist_ok=True)
                os.rename(p, os.path.join(nd, fn))
                moved += 1
    print('reclassified, moved:', moved)

if __name__ == '__main__':
    main()