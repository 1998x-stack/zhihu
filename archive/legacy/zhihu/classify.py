# Phase 3 (final): classify raw markdown files -> category folders under ~/Desktop/projects/zhihu/<category>/.
# Pure local pass - rerunnable.
import os, re, json, shutil
from collections import Counter

BASE = "/Users/x/Desktop/projects/zhihu"
RAW = BASE + "/_work/raw"

# Ordered rules; first matching keyword wins. Category names = folder names.
RULES = [
    ("体育", ["王楚钦", "樊振东", "跳水", "男单", "奥运会", "奥运", "兵乓球", "乒乓球", "世界杯", "体育", "球员", "马龙"]),
    ("娱乐文艺", ["赵本山", "郭德纲", "李小璐", "韩红", "好莱坞", "圣女贞德", "漫威", "变种人",
                  "进击的巨人", "电影", "电视剧", "综艺", "明星", "演员", "导演", "塌房", "动画"]),
    ("历史与人物", ["李世民", "洪承畴", "希特勒", "松赞干布", "文成公主", "朱棣", "杨广", "义和团",
                    "铁道部", "康熙", "慈禧", "朝代", "唐朝", "明朝", "隋朝", "清朝", "汉人", "鲜卑",
                    "阳谋", "古代"]),
    ("国际时政与外交", ["美国", "日本人", "日本", "俄罗斯", "乌克兰", "越南", "新加坡", "朝鲜",
                        "中东", "外交", "北约", "联合国", "移民", "小红书", "国际大事", "留学生", "外国"]),
    ("情感与两性", ["恋爱", "分手", "相亲", "结婚", "婚姻", "老公", "老婆", "真心", "被爱", "爱情",
                    "男人", "男性", "女人", "两性", "亲子鉴定", "少年", "外国女性"]),
    ("语言与文化", ["傻逼", "汉语", "词语", "脏话", "词汇", "语言"]),
    ("认知与心理", ["知识的诅咒", "无耻", "心理", "认知", "思维", "人性", "认识"]),
    ("职场与副业", ["副业", "工作", "职场", "裁员", "老板", "领导", "体制", "运维", "甲方", "晋升",
                    "offer", "辞职", "上班", "创业", "赚钱"]),
    ("财经与投资", ["美股", "股市", "股票", "投资", "理财", "买房", "房价", "虚拟货币", "比特币",
                    "一百万", "一万块", "葡萄酒", "财富", "有钱人", "基金", "商业"]),
    ("科技与互联网", ["人工智能", "AI", "大模型", "编程", "微软", "互联网", "芯片", "程序", "软件",
                     "算法", "机器人", "风力发电机"]),
    ("教育成长", ["教育", "学校", "大学", "学生", "老师", "家长会", "家长", "考试", "gap year",
                  "留学", "学霸", "霸凌", "00后", "考研", "教师", "学习"]),
    ("健康生活", ["减肥", "养生", "健身", "睡眠", "医疗", "健康", "饮食", "锻炼", "人最顶级"]),
    ("社会与法治", ["反诈", "诈骗", "案件", "法院", "判决", "律师", "警方", "通报", "间谍", "安全",
                    "热搜", "商K", "路易吉", "正义", "售卖", "鹦鹉", "死刑", "抓捕"]),
    ("社会与城市", ["火车", "民航", "水资源", "城市"]),
    ("生活趣闻与脑洞", ["笑点", "图片", "名字", "秘密", "段子", "随意", "牢A", "斩杀线", "竹哑铃",
                       "竹知了", "玩具", "孩子"]),
]

def meta_of(text):
    m = re.match(r'^---\n(.*?)\n---\n', text, re.S)
    fm = {}
    if m:
        for line in m.group(1).splitlines():
            if ':' in line:
                k, v = line.split(':', 1)
                k = k.strip(); v = v.strip()
                if v.startswith('"') and v.endswith('"'):
                    try:
                        v = json.loads(v)
                    except Exception:
                        pass
                fm[k] = v
    return fm

def classify(title, topics):
    title = title or ''
    for cat, kws in RULES:
        for kw in kws:
            if kw and kw in title:
                return cat
    for cat, kws in RULES:
        for kw in kws:
            for t in topics:
                if kw and kw in t:
                    return cat
    return "综合"

def main():
    files = sorted(f for f in os.listdir(RAW) if f.endswith('.md'))
    counts = Counter()
    for fn in files:
        text = open(os.path.join(RAW, fn), encoding='utf-8').read()
        fm = meta_of(text)
        topics = fm.get('topics', '')
        try:
            topics = json.loads(topics) if isinstance(topics, str) else topics
        except Exception:
            topics = []
        title = fm.get('title', '')
        likes = fm.get('likes', '')
        cat = classify(title, topics)
        counts[cat] += 1
        ddir = os.path.join(BASE, cat)
        os.makedirs(ddir, exist_ok=True)
        base = fn[:-3]
        name = f"{likes}_{base}.md" if str(likes).isdigit() else base + '.md'
        shutil.copyfile(os.path.join(RAW, fn), os.path.join(ddir, name))
    print("classification done:", dict(counts))

if __name__ == '__main__':
    main()