# -*- coding: utf-8 -*-
"""分时组合策略：按高开档位定制卖出规则 + 参数寻优（可执行口径）"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
S = json.load(open(os.path.join(BASE, 'minute15_samples.json'), encoding='utf-8'))
R = json.load(open(os.path.join(BASE, 'minute15_strategy_result.json'), encoding='utf-8'))

def stat(vals):
    if not vals: return {'n':0,'win':0,'win_rate':0,'avg':0,'total':0}
    w = sum(1 for v in vals if v > 0)
    return {'n':len(vals),'win':w,'win_rate':round(w/len(vals)*100,1),
            'avg':round(sum(vals)/len(vals),2),'total':round(sum(vals),2)}

def peak_fall_sell(b, fall):
    """可执行：从开盘后逐根跟踪最高价；一旦某根的最低价<=当时峰值-fall，按(峰值-fall)卖出(保守取该根收盘与触发价孰低)；
       收盘前未触发则收盘价卖。用15分钟粒度，触发价=峰值-fall"""
    peak = b[0]['o']
    for i, x in enumerate(b):
        peak = max(peak, x['h'])
        trigger = peak - fall
        if x['l'] <= trigger:
            # 保守成交价：取触发价与该根收盘的较小值(若跳水则收盘更低)
            return round(min(trigger, x['c']), 2)
    return b[-1]['c']

def early_high_sell(b, cutoff='10:30', fall=0.5):
    """早盘冲高回落卖：仅在前若干根内跟踪峰值，触及回落即卖；其余时间收盘卖"""
    peak = b[0]['o']; sold = None
    for x in b:
        if x['t'] > cutoff: break
        peak = max(peak, x['h'])
        if x['l'] <= peak - fall:
            sold = round(min(peak-fall, x['c']), 2); break
    return sold if sold is not None else b[-1]['c']

def open_or_peak(b, rise_th, fall):
    """高开>=rise_th: 冲高回落卖(带止盈保护); 否则开盘卖"""
    if b[0]['o'] >= rise_th:
        return peak_fall_sell(b, fall)
    return b[0]['o']

# ---------- 参数寻优：peak_fall 的 fall 参数 ----------
print('='*70)
print('移动止盈回落阈值参数寻优(全样本69笔)')
print('='*70)
param_scan = {}
for fall in [0.3,0.5,0.8,1.0,1.2,1.5,2.0,2.5,3.0]:
    v = stat([peak_fall_sell(s['bars'], fall) for s in S])
    param_scan[fall] = v
    print(f"  fall={fall:<4} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}% 总{v['total']:>7}%")

# ---------- 早盘窗口寻优 ----------
print('\n'+'='*70)
print('早盘冲高回落窗口寻优(fall=0.5)')
print('='*70)
cut_scan = {}
for cutoff in ['10:00','10:15','10:30','11:00','11:30','15:00']:
    v = stat([early_high_sell(s['bars'], cutoff, 0.5) for s in S])
    cut_scan[cutoff] = v
    print(f"  cutoff={cutoff:<6} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}% 总{v['total']:>7}%")

# ---------- 组合策略：按档位定制 ----------
print('\n'+'='*70)
print('组合策略(按高开档位定制)')
print('='*70)
BUCKETS = ['低开','平开','2-4%','4-6%','>=6%']

# 基础组合A: 低开/平开开盘卖; 2-6%冲高回落0.5%; >=6%移动止盈1.0%
def combo_A(s):
    b = s['bars']; o = b[0]['o']
    if o < 2: return b[0]['o']
    if o < 6: return peak_fall_sell(b, 0.5)
    return peak_fall_sell(b, 1.0)

# 组合B: 统一移动止盈1.0%
def combo_B(s): return peak_fall_sell(s['bars'], 1.0)

# 组合C: 加连板判断——收盘封涨停的按收盘卖,其余冲高回落
def combo_C(s):
    b = s['bars']
    if s['is_lian']: return b[-1]['c']
    return peak_fall_sell(b, 0.8)

# 组合D: 保守版——低开开盘卖,其余冲高回落0.8%
def combo_D(s):
    b = s['bars']; o = b[0]['o']
    if o < 0: return b[0]['o']
    return peak_fall_sell(b, 0.8)

# 组合E: 高开>=6%用开盘卖(因peak回落大),其余冲高回落
def combo_E(s):
    b = s['bars']; o = b[0]['o']
    if o >= 6: return b[0]['o']
    if o < 0: return b[0]['o']
    return peak_fall_sell(b, 0.6)

COMBOS = {'A·分档(低开开盘/2-6%回落0.5/≥6%回落1.0)':combo_A,
          'B·统一回落1.0%':combo_B,
          'C·连板持收盘/未板回落0.8%':combo_C,
          'D·低开开盘/其余回落0.8%':combo_D,
          'E·高开≥6%开盘卖/其余回落0.6%':combo_E}

combo_results = {}
for name, fn in COMBOS.items():
    v = stat([fn(s) for s in S])
    combo_results[name] = v
    print(f"  {name:<42} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}% 总{v['total']:>7}%")

# 基准对照
print('\n  基准:')
for name, fn in [('开盘卖', lambda s:s['bars'][0]['o']), ('收盘卖', lambda s:s['bars'][-1]['c'])]:
    v = stat([fn(s) for s in S]); print(f"    {name:<40} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}%")

# ---------- 最优组合的逐档表现 ----------
best_name = max(combo_results, key=lambda k: combo_results[k]['avg'])
best_fn = COMBOS[best_name]
print(f'\n>>> 最优组合: {best_name}')
by_bucket_combo = {}
for b in BUCKETS:
    sub = [s for s in S if s['bucket']==b]
    by_bucket_combo[b] = {
        'n': len(sub),
        'combo': stat([best_fn(s) for s in sub]),
        'open': stat([s['bars'][0]['o'] for s in sub]),
        'close': stat([s['bars'][-1]['c'] for s in sub]),
    }
    x=by_bucket_combo[b]
    print(f"  {b:<6} n={x['n']:<3} 组合{x['combo']['avg']:>6}% 开盘{x['open']['avg']:>6}% 收盘{x['close']['avg']:>6}%")

# 逐笔明细(最优组合)
detail = []
for s in S:
    b=s['bars']
    detail.append({
        'code':s['code'],'name':s['name'],'date':s['date'],'t1':s['t1'],
        'bucket':s['bucket'],'rank':s['rank'],'slot':s['slot'],
        'buy':s['buy'],'limit':s['limit'],
        'open':b[0]['o'],'close':b[-1]['c'],
        'high':max(x['h'] for x in b),'low':min(x['l'] for x in b),
        'high_time':b[max(range(len(b)),key=lambda i:b[i]['h'])]['t'],
        'combo_sell':round(best_fn(s),2),
        'is_lian':s['is_lian'],'idx_above_ma20':s['idx_above_ma20'],
        'day_lian_count':s['day_lian_count'],
    })

out = {
    'meta': R['meta'],
    'param_scan': {str(k):v for k,v in param_scan.items()},
    'cut_scan': cut_scan,
    'combo_results': combo_results,
    'best': best_name,
    'by_bucket_combo': by_bucket_combo,
    'detail': detail,
    'all_strategies': R['all'],
    'by_bucket_strategies': R['by_bucket'],
    'by_lian_strategies': R['by_lian'],
}
json.dump(out, open(os.path.join(BASE,'minute15_optimize_result.json'),'w',encoding='utf-8'), ensure_ascii=False, indent=1)
print('\n[OK] 已写出 minute15_optimize_result.json')
