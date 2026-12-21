# -*- coding: utf-8 -*-
"""
分档竞价卖出策略 · 前两只首板收益回测
口径：月股池每日首封时间最早的前两只首板，涨停价买入
新策略（用户给定）：
  1) 高开>=6%   ：强烈持有 -> 持有到次日收盘卖(ret_close)；连板率33-60%，叠加秒板63%
  2) 高开2-4%   ：观察 -> 首封秒板(<=09:35)可持有(ret_close)；否则竞价卖(ret_open)
  3) 平开0-2%   ：竞价卖出落袋(ret_open)
  4) 低开<0     ：坚决竞价卖(ret_open)
  4-6%区间用户未明确：单独做双假设敏感性(持有 vs 竞价卖)
注：ret_open/ret_close 相对涨停买入价；高开幅度沿用连板研究口径(ret_open)
"""
import json, os, statistics
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(BASE, 'lian_analysis.json'), encoding='utf-8'))
BT = json.load(open(os.path.join(BASE, 'backtest_result.json'), encoding='utf-8'))['trades']
BT_IDX = {(str(t['code']), str(t['date'])): t for t in BT}
rows = L['rows']

def get(r, key, default=0):
    t = BT_IDX.get((r['code'], r['date']))
    if not t: return default
    v = t.get(key, default)
    return v if isinstance(v, (int, float)) else default

def bucket(o):
    if o < 0:   return '低开<0'
    if o < 2:   return '平开0-2%'
    if o < 4:   return '高开2-4%'
    if o < 6:   return '高开4-6%'
    return '高开>=6%'

ORDER = ['低开<0', '平开0-2%', '高开2-4%', '高开4-6%', '高开>=6%']

def is_miao(r):
    return r.get('slot') == '秒板(≤09:35)'

def decide(r, mid_assume='hold'):
    """返回 (动作, 策略收益%)。mid_assume: 4-6%档假设 hold/竞价卖"""
    o = r['ret_open']
    b = bucket(o)
    if b == '低开<0':   return ('坚决竞价卖', r['ret_open'])
    if b == '平开0-2%': return ('竞价卖落袋', r['ret_open'])
    if b == '高开2-4%':
        if is_miao(r): return ('观察·秒板持有', r['ret_close'])
        return ('观察·竞价卖', r['ret_open'])
    if b == '高开4-6%':
        return ('持有(假设)' if mid_assume == 'hold' else '竞价卖(假设)',
                r['ret_close'] if mid_assume == 'hold' else r['ret_open'])
    return ('强烈持有', r['ret_close'])

def stat(vals):
    if not vals:
        return {'n': 0, 'win': 0, 'win_rate': 0.0, 'avg': 0.0, 'total': 0.0}
    wins = sum(1 for v in vals if v > 0)
    return {'n': len(vals), 'win': wins,
            'win_rate': round(wins / len(vals) * 100, 1),
            'avg': round(sum(vals) / len(vals), 2),
            'total': round(sum(vals), 2)}

def build_detail(mid_assume):
    detail = []
    for r in rows:
        action, sret = decide(r, mid_assume)
        detail.append({
            'code': r['code'], 'name': r['name'], 'date': r['date'],
            'rank': r['rank'], 'time': r['time'], 'slot': r['slot'],
            'bucket': bucket(r['ret_open']), 'action': action,
            'ret_open': r['ret_open'], 'ret_close': r['ret_close'],
            'ret_2d': get(r, 'ret_2d'), 'ret_3d': get(r, 'ret_3d'),
            'is_lian': r['is_lian'], 'limit': r['limit'],
            'sret': round(sret, 2), 'delta': round(sret - r['ret_open'], 2),
        })
    return detail

def summarize(detail):
    overall = stat([d['sret'] for d in detail])
    orig = stat([d['ret_open'] for d in detail])
    holdall = stat([d['ret_close'] for d in detail])
    by_bucket = {}
    for b in ORDER:
        sub = [d for d in detail if d['bucket'] == b]
        by_bucket[b] = {
            'stat': stat([d['sret'] for d in sub]),
            'orig': stat([d['ret_open'] for d in sub]),
            'hold': stat([d['ret_close'] for d in sub]),
            'h2': stat([d['ret_2d'] for d in sub]),
            'h3': stat([d['ret_3d'] for d in sub]),
            'lian_rate': round(sum(d['is_lian'] for d in sub) / len(sub) * 100, 1) if sub else 0,
            'actions': {},
        }
        acts = defaultdict(list)
        for d in sub: acts[d['action']].append(d['sret'])
        for a, v in acts.items(): by_bucket[b]['actions'][a] = stat(v)
    return {'overall': overall, 'orig': orig, 'holdall': holdall, 'by_bucket': by_bucket}

res_hold = build_detail('hold')
res_sell = build_detail('sell')
S_H = summarize(res_hold)
S_S = summarize(res_sell)

# 关键子样本
sub = lambda bs, fn: [d for d in res_hold if d['bucket'] in bs and fn(d)]
miao24 = sub(['高开2-4%'], lambda d: d['action'] == '观察·秒板持有')
nonmiao24 = sub(['高开2-4%'], lambda d: d['action'] == '观察·竞价卖')
big = [d for d in res_hold if d['bucket'] == '高开>=6%']
big_lian = [d for d in big if d['is_lian']]
big_nolian = [d for d in big if not d['is_lian']]

subs = {
    '2-4%秒板持有': stat([d['sret'] for d in miao24]),
    '2-4%非秒板竞价卖': stat([d['sret'] for d in nonmiao24]),
    '>=6%连板': stat([d['sret'] for d in big_lian]),
    '>=6%未连板': stat([d['sret'] for d in big_nolian]),
    '>=6%连板持2日': stat([d['ret_2d'] for d in big_lian]),
    '>=6%连板持3日': stat([d['ret_3d'] for d in big_lian]),
    '>=6%未连板持2日': stat([d['ret_2d'] for d in big_nolian]),
}

out = {
    'meta': {'n': len(rows), 'days': len(set(r['date'] for r in rows)),
             'note': '4-6%区间用户策略未明确，给出两种假设；主口径采用“持有”假设',
             'sec_threshold': '09:35', 'ret_basis': '相对涨停买入价'},
    'hold_assume': dict(S_H, subs=subs),
    'sell_assume': S_S,
    'detail_hold': res_hold,
    'detail_sell': res_sell,
}
json.dump(out, open(os.path.join(BASE, 'sell_strategy_result.json'), 'w', encoding='utf-8'),
          ensure_ascii=False, indent=1)

print('=== 分档卖出策略回测结果 ===')
print(f"样本 {len(rows)} 笔 / {out['meta']['days']} 个交易日\n")
for tag, S in [('原策略·全部竞价卖', S_H['orig']), ('全部持有到收盘', S_H['holdall']),
               ('用户策略·4-6%持有', S_H['overall']), ('用户策略·4-6%竞价卖', S_S['overall'])]:
    print(f"{tag:<20}: 胜率{S['win_rate']:>5}% 均收益{S['avg']:>6}% 总{S['total']:>8}%")
print('\n--- 分档明细(4-6%持有假设) ---')
for b in ORDER:
    x = S_H['by_bucket'][b]
    print(f"  {b:<10} n={x['stat']['n']:<4} 连板率{x['lian_rate']:>5}% | "
          f"竞价卖{x['orig']['avg']:>6}% 持收盘{x['hold']['avg']:>6}% 持2日{x['h2']['avg']:>6}% 持3日{x['h3']['avg']:>6}% | "
          f"策略{x['stat']['avg']:>6}%")
print('\n--- 关键子样本 ---')
for k, v in subs.items(): print(f"  {k:<20} n={v['n']:<4} 胜率{v['win_rate']:>5}% 均收益{v['avg']:>6}%")
print('\n[OK] 已写出 sell_strategy_result.json')
