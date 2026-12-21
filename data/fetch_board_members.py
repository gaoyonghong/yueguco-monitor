# -*- coding: utf-8 -*-
"""拉取股池125只的东财板块归属（慢变数据，周末可取），并生成 code->行业/概念板块 映射。
过滤宽基/地域/风格板块（次新/融资融股/QFII/沪股通/深股通/机构重仓/标准普尔/富时/MSCI/成渝/各省市板块 等），
保留行业(BK1xxx行业)与概念题材，用于板块联动统计。"""
import json, os, time, urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
POOL = json.load(open(os.path.join(BASE, 'pool_current.json'), encoding='utf-8'))

# 过滤词：地域/风格/交易属性板块，不用于联动
SKIP_KW = ['板块', '次新', '融资融券', 'QFII', '沪股通', '深股通', '机构重仓', '基金重仓',
           '社保重仓', '标准普尔', '富时', 'MSCI', '上证', '深证', '创业板', '科创板', '转融券',
           '预盈预增', 'ST股', '昨日', '白酒', 'GDR', 'CDR', 'B股', 'AH股', '股权激励', '回购',
           '高送转', '送转', '参股', '举牌', '股权转让', '重组', '壳资源', '低价股', '高价股',
           '超级品牌', '茅指数', '宁组合', '中字头', '央企', '国企改革']

def fetch(code, mkt):
    secid = ('1.' if mkt == '1' else '0.') + code
    url = ('https://push2.eastmoney.com/api/qt/slist/get?spt=3&fltt=2&invt=2'
           '&fields=f12,f13,f14,f3,f62&secid=' + secid + '&pn=1&np=1&pz=80&_=' + str(int(time.time()*1000)))
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0', 'Referer': 'https://quote.eastmoney.com/'})
    for att in range(2):
        try:
            r = urllib.request.urlopen(req, timeout=8).read().decode('utf-8')
            j = json.loads(r)
            diff = (j.get('data') or {}).get('diff') or {}
            arr = diff if isinstance(diff, list) else list(diff.values())
            out = []
            for d in arr:
                c = str(d.get('f12', '')); n = str(d.get('f14', ''))
                if not c or any(kw in n for kw in SKIP_KW):
                    continue
                out.append({'code': c, 'name': n})
            return out
        except Exception:
            time.sleep(0.3)
    return []

result = {}
for i, s in enumerate(POOL):
    code = s['code']
    bs = fetch(code, s.get('mkt', '1'))
    result[code] = bs
    if (i+1) % 25 == 0:
        print('fetch', i+1, '/', len(POOL), 'last', code, len(bs))
    time.sleep(0.06)

json.dump(result, open(os.path.join(BASE, 'board_members.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
covered = sum(1 for v in result.values() if v)
print('done. covered', covered, '/', len(POOL))
