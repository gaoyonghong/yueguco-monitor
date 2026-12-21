# -*- coding: utf-8 -*-
"""为秒板炸板案例补充三维度：大盘环境 / 涨停基因 / 位置。"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
CASES = json.load(open(os.path.join(BASE, 'seal_break_cases.json'), encoding='utf-8'))
DAY = json.load(open(os.path.join(BASE, 'daily_onemonth.json'), encoding='utf-8'))
IDX = json.load(open(os.path.join(BASE, 'index_sh_daily.json'), encoding='utf-8'))

def limit_rate(code, name=''):
    if code.startswith(('300', '301', '688', '689')): return 0.20
    if 'ST' in name: return 0.05
    return 0.10

# 大盘：日期 -> {chg, close, ma20, above}
idx_sorted = sorted(IDX, key=lambda x: x['day'])
idx_info = {}
closes = [float(b['close']) for b in idx_sorted]
for i, b in enumerate(idx_sorted):
    d = b['day'][:10]
    c = float(b['close'])
    pc = float(idx_sorted[i-1]['close']) if i > 0 else c
    ma20 = sum(closes[max(0, i-19):i+1]) / len(closes[max(0, i-19):i+1])
    idx_info[d] = {
        'chg': round((c - pc) / pc * 100, 2),
        'close': round(c, 2),
        'ma20': round(ma20, 2),
        'above': c > ma20
    }

# 涨停基因：个股近60交易日涨停次数、近20日涨停次数、炸板前是否连板、60日分位
def gene(code, name, date):
    bars = sorted(DAY.get(code, []), key=lambda x: x['day'])
    lr = limit_rate(code, name)
    up_days = []   # 涨停日
    for i in range(1, len(bars)):
        pc = float(bars[i-1]['close'])
        hi = float(bars[i]['high'])
        zt = round(pc * (1 + lr), 2)
        if hi >= zt * 0.995:
            up_days.append(bars[i]['day'][:10])
    # 当日索引
    idx = next((i for i, b in enumerate(bars) if b['day'][:10] == date), None)
    if idx is None:
        return {}
    up60 = [d for d in up_days if d <= date]
    up20 = [d for d in up60 if d >= bars[max(0, idx-20)]['day'][:10]]
    # 连板：前1日/前2日是否涨停
    prev1 = bars[idx-1]['day'][:10] if idx >= 1 else ''
    prev2 = bars[idx-2]['day'][:10] if idx >= 2 else ''
    lian = 1 + (1 if prev1 in up_days else 0) + (1 if (prev1 in up_days and prev2 in up_days) else 0)
    # 60日分位：当日收盘在近60日高低区间的位置
    window = bars[max(0, idx-59):idx+1]
    his = [float(b['high']) for b in window]
    los = [float(b['low']) for b in window]
    cur = float(bars[idx]['close'])
    pos60 = round((cur - min(los)) / (max(his) - min(los)) * 100, 1) if max(his) > min(los) else 50
    # 前收相对20日均线的乖离
    win20 = [float(b['close']) for b in bars[max(0, idx-20):idx]]
    ma20 = sum(win20) / len(win20) if win20 else cur
    bias = round((cur - ma20) / ma20 * 100, 1)
    return {
        'up60': len(up60), 'up20': len(up20),
        'lian': lian, 'prevUp': prev1 in up_days,
        'pos60': pos60, 'bias20': bias,
        'recentUpDates': up20[-5:]
    }

out = []
for c in CASES:
    d = dict(c)
    d['market'] = idx_info.get(c['date'], {})
    d['gene'] = gene(c['code'], c['name'], c['date'])
    d.pop('path', None)  # 精简
    out.append(d)

json.dump(out, open(os.path.join(BASE, 'seal_break_enriched.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('增强完成', len(out), '例')
for d in out:
    g = d['gene']; m = d['market']
    print(f"{d['date']} {d['code']} {d['name']:<6} 大盘{m.get('chg')}% {'站上' if m.get('above') else '破'}20日 | 涨停基因20日{g.get('up20')}次 连板{g.get('lian')} 分位{g.get('pos60')}% 乖离{g.get('bias20')}% | 回落{d['fallFromLimit']}%")
