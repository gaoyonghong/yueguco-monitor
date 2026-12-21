# -*- coding: utf-8 -*-
"""
分档竞价卖出策略 V2 · 前两只首板收益回测（用户精细版）
口径：月股池每日首封最早的前两只首板，涨停价买入；高开幅度=ret_open(相对涨停买入价)

策略规则（用户给定 V2）：
  ① 低开<0          → 坚决竞价卖  = ret_open
  ② 平开0-2%        → 竞价卖落袋  = ret_open
  ③ 高开2-4%        → 秒板持有(带动态退出)，非秒板竞价卖
       秒板动态退出：回落至0.5%直接卖出；15分钟上涨至均线以上持有，回落破均线2分钟未收回卖出
       [日线近似] ret_low<=0.5 视为触发卖出：
          保守(主口径)：若 ret_close<0.5 按 ret_close(尾盘竞价)，否则按 0.5%
          乐观(对照)  ：一律按 0.5%
          未触发(ret_low>0.5)：持有到收盘 ret_close
       [无法回测] 15分钟均线/破均线2分钟 — 缺分钟数据，用"持有到收盘"作代理
  ④ 高开4-6%        → 竞价卖 = ret_open
  ⑤ 高开>=6%        → 三条件同时满足才持有博连板，否则竞价卖
       三条件：秒板/早盘首封(slot∈{秒板,早盘}) + 大盘站上20日线(idx_above_ma20) + 板块联动>=2(day_lian_count>=2)
       持有：当日封板(连板)继续持有；连板失败尾盘竞价出 → 当日收益均按 ret_close
       延伸：连板成功持2日/3日另列

样本限制：347笔/205交易日；高开>=6%仅37笔、其中三条件满足16笔；2-4%秒板13笔
"""
import json, os, statistics
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(BASE, 'lian_analysis.json'), encoding='utf-8'))
BT = json.load(open(os.path.join(BASE, 'backtest_result.json'), encoding='utf-8'))['trades']
BT_IDX = {(str(t['code']), str(t['date'])): t for t in BT}
rows = L['rows']

def gv(r, key, default=0.0):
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

def is_miao(r):   return r.get('slot') == '秒板(≤09:35)'
def is_early(r):  return r.get('slot') in ('秒板(≤09:35)', '早盘(09:35-10:00)')

def triple(r):
    return is_early(r) and bool(r['idx_above_ma20']) and r['day_lian_count'] >= 2

def miao_exit(r, mode='conservative'):
    """2-4%秒板动态退出的日线近似，返回(卖价, 说明)"""
    low = gv(r, 'ret_low'); close = r['ret_close']; op = r['ret_open']
    if low > 0.5:
        return (close, '未回落·持有到收盘(均线代理)')
    # 盘中曾回落至0.5%以下，触发卖出
    if mode == 'conservative':
        # 保守：若收盘已低于0.5%，说明未能全身而退，按尾盘竞价(收盘)成交
        px = close if close < 0.5 else 0.5
        return (px, '回落0.5%触发·尾盘竞价出' if close < 0.5 else '回落0.5%触发·卖出')
    return (0.5, '回落0.5%触发·卖出(乐观)')

def decide(r, mode='conservative'):
    o = r['ret_open']; b = bucket(o)
    if b == '低开<0':   return ('坚决竞价卖', o, '')
    if b == '平开0-2%': return ('竞价卖落袋', o, '')
    if b == '高开4-6%': return ('竞价卖', o, '')
    if b == '高开2-4%':
        if is_miao(r):
            px, why = miao_exit(r, mode)
            return ('秒板持有·动态退出', px, why)
        return ('非秒板·竞价卖', o, '')
    # 高开>=6%
    if triple(r):
        return ('三条件持有·博连板', r['ret_close'],
                '连板封板' if r['is_lian'] else '连板失败·尾盘竞价出')
    return ('未达三条件·竞价卖', o, '')

def stat(vals):
    if not vals: return {'n':0,'win':0,'win_rate':0.0,'avg':0.0,'total':0.0}
    w = sum(1 for v in vals if v > 0)
    return {'n':len(vals),'win':w,'win_rate':round(w/len(vals)*100,1),
            'avg':round(sum(vals)/len(vals),2),'total':round(sum(vals),2)}

def build(mode):
    detail = []
    for r in rows:
        act, px, why = decide(r, mode)
        detail.append({
            'code':r['code'],'name':r['name'],'date':r['date'],'rank':r['rank'],
            'time':r['time'],'slot':r['slot'],'bucket':bucket(r['ret_open']),
            'action':act,'why':why,'sret':round(px,2),
            'delta':round(px - r['ret_open'],2),
            'ret_open':r['ret_open'],'ret_close':r['ret_close'],
            'ret_low':gv(r,'ret_low'),'ret_high':gv(r,'ret_high'),
            'ret_2d':gv(r,'ret_2d'),'ret_3d':gv(r,'ret_3d'),
            'is_lian':r['is_lian'],'limit':r['limit'],
            'idx_above_ma20':bool(r['idx_above_ma20']),'day_lian_count':r['day_lian_count'],
            'triple':triple(r),
        })
    return detail

def summarize(detail):
    overall = stat([d['sret'] for d in detail])
    orig = stat([d['ret_open'] for d in detail])
    holdall = stat([d['ret_close'] for d in detail])
    bb = {}
    for b in ORDER:
        sub=[d for d in detail if d['bucket']==b]
        acts=defaultdict(list)
        for d in sub: acts[d['action']].append(d['sret'])
        bb[b]={'stat':stat([d['sret'] for d in sub]),'orig':stat([d['ret_open'] for d in sub]),
               'hold':stat([d['ret_close'] for d in sub]),
               'lian_rate':round(sum(d['is_lian'] for d in sub)/len(sub)*100,1) if sub else 0,
               'actions':{a:stat(v) for a,v in acts.items()}}
    return {'overall':overall,'orig':orig,'holdall':holdall,'by_bucket':bb}

D_CONS = build('conservative'); D_OPT = build('optimistic')
S_CONS = summarize(D_CONS); S_OPT = summarize(D_OPT)

# 关键分组
def substat(fn, key='sret', data=D_CONS):
    return stat([d[key] for d in data if fn(d)])

subs = {
    'ge6_三条件持有': substat(lambda d: d['bucket']=='高开>=6%' and d['triple']),
    'ge6_未达条件竞价卖': substat(lambda d: d['bucket']=='高开>=6%' and not d['triple']),
    'ge6_三条件连板持2日': substat(lambda d: d['bucket']=='高开>=6%' and d['triple'] and d['is_lian'], 'ret_2d'),
    'ge6_三条件连板持3日': substat(lambda d: d['bucket']=='高开>=6%' and d['triple'] and d['is_lian'], 'ret_3d'),
    'ge6_三条件未连板': substat(lambda d: d['bucket']=='高开>=6%' and d['triple'] and not d['is_lian']),
    'miao24_动态退出': substat(lambda d: d['bucket']=='高开2-4%' and d['action']=='秒板持有·动态退出'),
    'miao24_触发卖出': substat(lambda d: d['bucket']=='高开2-4%' and '回落0.5%触发' in d['why']),
    'miao24_未触发持有': substat(lambda d: d['bucket']=='高开2-4%' and d['action']=='秒板持有·动态退出' and '触发' not in d['why']),
}

out = {
  'meta':{'n':len(rows),'days':len(set(r['date'] for r in rows)),
          'note':'分钟数据缺失：15分钟均线/破均线2分钟规则无法回测，用持有到收盘代理；回落0.5%用ret_low日线近似',
          'primary':'保守口径(主)', 'compare':'乐观口径(对照)'},
  'conservative':dict(S_CONS, subs=subs),
  'optimistic':S_OPT,
  'detail_conservative':D_CONS,
  'detail_optimistic':D_OPT,
}
json.dump(out, open(os.path.join(BASE,'sell_strategy_v2_result.json'),'w',encoding='utf-8'),
          ensure_ascii=False, indent=1)

print('=== V2 策略回测结果 ===')
print(f"样本 {len(rows)} 笔 / {out['meta']['days']} 交易日\n")
for tag, S in [('原策略·全部竞价卖',S_CONS['orig']),('全部持有到收盘',S_CONS['holdall']),
               ('V2策略·保守口径(主)',S_CONS['overall']),('V2策略·乐观口径(对照)',S_OPT['overall'])]:
    print(f"{tag:<22}: 胜率{S['win_rate']:>5}% 均收益{S['avg']:>6}% 总{S['total']:>8}%")
print('\n--- 分档(V2保守) ---')
for b in ORDER:
    x=S_CONS['by_bucket'][b]
    print(f"  {b:<10} n={x['stat']['n']:<4} 连板率{x['lian_rate']:>5}% | 原卖{x['orig']['avg']:>6}% V2={x['stat']['avg']:>6}% 胜率{x['stat']['win_rate']:>5}%")
    for a,v in x['actions'].items():
        print(f"      · {a}: n={v['n']} 均{v['avg']}%")
print('\n--- 关键分组 ---')
for k,v in subs.items(): print(f"  {k:<24} n={v['n']:<4} 胜率{v['win_rate']:>5}% 均收益{v['avg']:>6}%")
print('\n[OK] 已写出 sell_strategy_v2_result.json')
