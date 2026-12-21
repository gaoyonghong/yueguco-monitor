# -*- coding: utf-8 -*-
"""组合条件回测: 寻找稳定盈利的首板打板系统"""
import json, statistics
from collections import defaultdict

r = json.load(open('C:/Users/Administrator/WorkBuddy/spaces/2026_12_08_21-21-44/data/backtest_result.json', encoding='utf-8'))
trades = r['trades']

def stat(vals):
    vals = [v for v in vals if v is not None]
    if not vals: return None
    wins = [v for v in vals if v > 0]; losses = [v for v in vals if v <= 0]
    return {
        'n': len(vals),
        'win': round(len(wins)/len(vals)*100, 1),
        'avg': round(statistics.mean(vals), 2),
        'med': round(statistics.median(vals), 2),
        'pl': round(abs(statistics.mean(wins)/statistics.mean(losses)),2) if losses and statistics.mean(losses)!=0 else None,
    }

def show(name, subset, key='ret_open'):
    s = stat([t[key] for t in subset])
    if not s: 
        print(f'{name}: 无样本'); return
    print(f'{name}: n={s["n"]:>3} 胜率={s["win"]:>5}% 均值={s["avg"]:>6}% 中位={s["med"]:>6}% 盈亏比={s["pl"]}')

print('=== 单因子(次日开盘卖出) ===')
conds = {
    '全部首板': lambda t: True,
    '低位(<30%)': lambda t: t['pos60'] < 0.3,
    '大盘小涨以上(>0.5%)': lambda t: t.get('idx_chg',0) > 0.5,
    '大盘20日线上': lambda t: t.get('idx_above_ma20',False),
    '20日乖离<5%': lambda t: t['bias20'] < 5,
    '温和放量(1.2-2)': lambda t: 1.2 <= t['vol_ratio'] < 2,
}
for name, f in conds.items():
    show(name, [t for t in trades if f(t)])

print('\n=== 组合系统(次日开盘卖出) ===')
combos = {
    '系统A: 低位 + 大盘20日线上': lambda t: t['pos60']<0.3 and t.get('idx_above_ma20',False),
    '系统B: 低位 + 大盘小涨以上': lambda t: t['pos60']<0.3 and t.get('idx_chg',0)>0.5,
    '系统C: 低位 + 乖离<5%': lambda t: t['pos60']<0.3 and t['bias20']<5,
    '系统D: 低位 + 大盘线上 + 乖离<5%': lambda t: t['pos60']<0.3 and t.get('idx_above_ma20',False) and t['bias20']<5,
    '系统E: 低位 + 大盘线上 + 温和放量': lambda t: t['pos60']<0.3 and t.get('idx_above_ma20',False) and 1.2<=t['vol_ratio']<2,
    '系统F: 低位 + 大盘小涨 + 乖离<5%': lambda t: t['pos60']<0.3 and t.get('idx_chg',0)>0.5 and t['bias20']<5,
    '系统G: 排除中位 + 大盘线上': lambda t: not (0.3<=t['pos60']<0.6) and t.get('idx_above_ma20',False),
}
for name, f in combos.items():
    show(name, [t for t in trades if f(t)])

print('\n=== 组合系统(次日收盘卖出, 验证稳健性) ===')
for name, f in combos.items():
    show(name, [t for t in trades if f(t)], 'ret_close')

print('\n=== 最优系统逐月表现(次日开盘) ===')
best = [t for t in trades if t['pos60']<0.3 and t.get('idx_above_ma20',False)]
g = defaultdict(list)
for t in best: g[str(t['date'])[:6]].append(t['ret_open'])
for m in sorted(g):
    s=stat(g[m]); print(f'  {m}: n={s["n"]:>2} 胜率={s["win"]:>5}% 均值={s["avg"]}%')

print('\n=== 反面: 最差组合(应规避) ===')
worst = {
    '中位(30-60%)': lambda t: 0.3<=t['pos60']<0.6,
    '中位 + 大盘20日线下': lambda t: 0.3<=t['pos60']<0.6 and not t.get('idx_above_ma20',True),
    '乖离>10% + 大盘震荡': lambda t: t['bias20']>10 and -0.5<=t.get('idx_chg',0)<=0.5,
}
for name,f in worst.items():
    show(name,[t for t in trades if f(t)])

# 保存组合结果供HTML使用
combo_out={}
for name,f in {**conds,**combos,**worst}.items():
    combo_out[name]={'ret_open':stat([t['ret_open'] for t in trades if f(t)]),
                     'ret_close':stat([t['ret_close'] for t in trades if f(t)])}
combo_out['best_monthly']={m:stat(v) for m,v in sorted(g.items())}
json.dump(combo_out, open('C:/Users/Administrator/WorkBuddy/spaces/2026_12_08_21-21-44/data/combo_result.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
