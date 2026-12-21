# -*- coding: utf-8 -*-
"""基于T+1日15分钟分时路径，系统回测多类卖出策略，寻找最优规则"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
S = json.load(open(os.path.join(BASE, 'minute15_samples.json'), encoding='utf-8'))
print(f'样本 {len(S)} 笔 T+1分时路径\n')

# ---------- 策略定义：输入bars(15分钟,每根o/h/l/c为相对买入价%),返回卖出收益% ----------
def sell_open(b):        # 开盘价卖
    return b[0]['o']

def sell_close(b):       # 收盘价卖
    return b[-1]['c']

def sell_high(b):        # 日内最高卖(理想上限)
    return max(x['h'] for x in b)

def sell_after_first(b, n=1):  # 第n根收盘卖
    return b[min(n, len(b)-1)]['c']

def sell_tail(b, n=2):   # 尾盘最后n根均价卖
    tail = b[-n:]
    return round(sum(x['c'] for x in tail) / len(tail), 2)

def sell_th(b, th, below=True):  # 触及阈值卖: 涨到th卖(止盈) / 跌破th卖(止损)
    for x in b:
        if below and x['l'] <= th: return th
        if (not below) and x['h'] >= th: return th
    return b[-1]['c']

def sell_ma_cross(b, period=2, mode='break'):
    """均线交叉: 价格(每根close)上穿/下穿period根均线时卖
       mode='break': 跌破均线卖(跟踪止盈); mode='above': 站上均线持有否则收盘卖"""
    closes = [x['c'] for x in b]
    ma = None
    for i, x in enumerate(b):
        window = closes[max(0, i-period+1):i+1]
        m = sum(window)/len(window)
        if mode == 'break' and i >= 1 and x['c'] < m and closes[i-1] >= (sum(closes[max(0,i-period):i])/len(closes[max(0,i-period):i])):
            return x['c']
        ma = m
    return closes[-1]

def sell_trailing(b, trail=1.5, start=3):
    """移动止盈: 从最高点回落trail%卖出; 未触发则收盘卖"""
    peak = b[0]['o']
    for x in b[start:]:
        peak = max(peak, x['h'])
        if x['l'] <= peak - trail:
            return round(peak - trail, 2)
    return b[-1]['c']

def sell_rise_then_fall(b, rise=1.0, fall=0.5):
    """冲高回落卖: 若盘中曾涨到开盘+rise%,之后回落到该高点-fall%卖;未达则收盘卖"""
    base = b[0]['o']; peak = base; triggered = False
    for x in b:
        if x['h'] >= base + rise: triggered = True
        if triggered:
            peak = max(peak, x['h'])
            if x['l'] <= peak - fall:
                return round(peak - fall, 2)
    return b[-1]['c']

STRATS = {
    '①开盘价卖': lambda b: sell_open(b),
    '②收盘价卖': lambda b: sell_close(b),
    '③尾盘均价卖(末2根)': lambda b: sell_tail(b, 2),
    '④第1根收盘卖': lambda b: sell_after_first(b, 0),
    '⑤第2根收盘卖': lambda b: sell_after_first(b, 1),
    '⑥第4根收盘卖(10:15)': lambda b: sell_after_first(b, 3),
    '⑦触及+3%止盈卖': lambda b: sell_th(b, 3.0, False),
    '⑧触及+5%止盈卖': lambda b: sell_th(b, 5.0, False),
    '⑨跌破0%止损卖': lambda b: sell_th(b, 0.0, True),
    '⑩跌破-2%止损卖': lambda b: sell_th(b, -2.0, True),
    '⑪移动止盈1.5%': lambda b: sell_trailing(b, 1.5),
    '⑫移动止盈2%': lambda b: sell_trailing(b, 2.0),
    '⑬冲高1%回落0.5%卖': lambda b: sell_rise_then_fall(b, 1.0, 0.5),
    '⑭跌破2根均线卖': lambda b: sell_ma_cross(b, 2, 'break'),
    '⑮日内最高卖(上限)': lambda b: sell_high(b),
}

def stat(vals):
    if not vals: return {'n':0,'win':0,'win_rate':0,'avg':0,'total':0}
    w = sum(1 for v in vals if v > 0)
    return {'n':len(vals),'win':w,'win_rate':round(w/len(vals)*100,1),
            'avg':round(sum(vals)/len(vals),2),'total':round(sum(vals),2)}

# ---------- 全样本策略对比 ----------
print('='*70)
print('全样本(69笔) 各卖出策略收益对比')
print('='*70)
results = {}
for name, fn in STRATS.items():
    vals = [fn(s['bars']) for s in S]
    results[name] = stat(vals)
for name, v in sorted(results.items(), key=lambda kv: -kv[1]['avg']):
    print(f"  {name:<22} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}% 总{v['total']:>7}%")

# ---------- 按高开档位分组，找每档最优 ----------
print('\n'+'='*70)
print('按高开档位分组 · 每档最优策略')
print('='*70)
BUCKETS = ['低开', '平开', '2-4%', '4-6%', '>=6%']
by_bucket = {}
for b in BUCKETS:
    sub = [s for s in S if s['bucket'] == b]
    if not sub: continue
    rr = {}
    for name, fn in STRATS.items():
        rr[name] = stat([fn(s['bars']) for s in sub])
    by_bucket[b] = rr
    top = sorted(rr.items(), key=lambda kv: -kv[1]['avg'])[:5]
    print(f"\n【{b}】n={len(sub)}")
    for name, v in top:
        print(f"    {name:<22} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}%")

# ---------- 按是否连板分组 ----------
print('\n'+'='*70)
print('按连板/未连板分组 · 最优策略')
print('='*70)
by_lian = {}
for tag, cond in [('连板', True), ('未连板', False)]:
    sub = [s for s in S if s['is_lian'] == cond]
    rr = {}
    for name, fn in STRATS.items():
        rr[name] = stat([fn(s['bars']) for s in sub])
    by_lian[tag] = rr
    top = sorted(rr.items(), key=lambda kv: -kv[1]['avg'])[:5]
    print(f"\n【{tag}】n={len(sub)}")
    for name, v in top:
        print(f"    {name:<22} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}%")

# ---------- 分时路径特征统计 ----------
print('\n'+'='*70)
print('T+1分时路径特征(相对买入价%)')
print('='*70)
def feat(s):
    b = s['bars']
    return {
        'open': b[0]['o'],
        'high': max(x['h'] for x in b),
        'low': min(x['l'] for x in b),
        'close': b[-1]['c'],
        'high_time': b[max(range(len(b)), key=lambda i: b[i]['h'])]['t'],
        'high_in_first4': max(x['h'] for x in b[:4]),
        'high_after4': max(x['h'] for x in b[4:]),
        'close_vs_high': round(b[-1]['c'] - max(x['h'] for x in b), 2),
    }
feats = [dict(feat(s), bucket=s['bucket'], lian=s['is_lian']) for s in S]
import statistics
for b in BUCKETS:
    sub = [f for f in feats if f['bucket'] == b]
    if not sub: continue
    print(f"  {b:<6} n={len(sub):<3} 平均最高={statistics.mean(f['high'] for f in sub):>6.2f}% "
          f"平均收盘={statistics.mean(f['close'] for f in sub):>6.2f}% "
          f"高点回落={statistics.mean(f['close_vs_high'] for f in sub):>6.2f}% "
          f"高点早盘占比={sum(1 for f in sub if f['high_time']<'10:30')/len(sub)*100:.0f}%")

# ---------- 保存结果 ----------
out = {
    'meta': {'n': len(S), 'start': min(s['date'] for s in S), 'end': max(s['date'] for s in S),
             'data': '新浪15分钟K线, T+1日16根',
             'limit': '1分钟线仅最近5交易日, 无法覆盖三个月; 15分钟为可用最高粒度'},
    'all': results,
    'by_bucket': by_bucket,
    'by_lian': by_lian,
    'feats': feats,
    'samples': S,
}
json.dump(out, open(os.path.join(BASE, 'minute15_strategy_result.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('\n[OK] 已写出 minute15_strategy_result.json')
