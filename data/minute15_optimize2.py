# -*- coding: utf-8 -*-
"""分时策略V2：修正执行价口径 + 逐档穷举最优规则"""
import json, os, itertools
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
S = json.load(open(os.path.join(BASE, 'minute15_samples.json'), encoding='utf-8'))

def stat(vals):
    if not vals: return {'n':0,'win':0,'win_rate':0.0,'avg':0.0,'total':0.0}
    w = sum(1 for v in vals if v > 0)
    return {'n':len(vals),'win':w,'win_rate':round(w/len(vals)*100,1),
            'avg':round(sum(vals)/len(vals),2),'total':round(sum(vals),2)}

# ---- 卖出规则库(可执行口径) ----
def r_open(b, **kw):     return b[0]['o']
def r_close(b, **kw):    return b[-1]['c']
def r_high(b, **kw):     return max(x['h'] for x in b)
def r_tail(b, n=2, **kw):
    return round(sum(x['c'] for x in b[-n:])/min(n,len(b)),2)

def r_trail(b, fall=1.0, use='trigger', **kw):
    """移动止盈: 峰值回落fall卖出。use=trigger按触发价; use=close按该根收盘"""
    peak=b[0]['o']; peak_i=0
    for i,x in enumerate(b):
        if x['h']>peak: peak=x['h']; peak_i=i
        if i>peak_i and x['l']<=peak-fall:
            return round(peak-fall,2) if use=='trigger' else x['c']
    return b[-1]['c']

def r_take(b, target=3.0, **kw):
    """止盈: 盘中触及target即卖(挂单),未达收盘卖"""
    for x in b:
        if x['h']>=target: return target
    return b[-1]['c']

def r_stop(b, stop=0.0, **kw):
    """止损: 盘中跌破stop即卖"""
    for x in b:
        if x['l']<=stop: return round(stop,2)
    return b[-1]['c']

def r_combo(b, target=3.0, fall=1.0, **kw):
    """止盈+移动止盈: 先挂target止盈;未达则跟踪peak回落fall卖;都没有收盘卖"""
    peak=b[0]['o']; peak_i=0
    for i,x in enumerate(b):
        if x['h']>=target: return target
        if x['h']>peak: peak=x['h']; peak_i=i
        if i>peak_i and x['l']<=peak-fall: return round(peak-fall,2)
    return b[-1]['c']

def r_take_then_trail(b, target=4.0, fall=1.0, **kw):
    """冲高target后启动移动止盈fall;未冲高则收盘卖"""
    peak=b[0]['o']; peak_i=0; armed=False
    for i,x in enumerate(b):
        if x['h']>=target: armed=True
        if x['h']>peak: peak=x['h']; peak_i=i
        if armed and i>peak_i and x['l']<=peak-fall: return round(peak-fall,2)
    return b[-1]['c']

RULES = {
    '开盘卖': r_open,
    '收盘卖': r_close,
    '尾盘2根均价': r_tail,
    '日内最高(上限)': r_high,
}
for f in [0.5,1.0,1.5,2.0]:
    RULES[f'移动止盈回落{f}%(触发价)'] = (lambda f: (lambda b: r_trail(b,f,'trigger')))(f)
    RULES[f'移动止盈回落{f}%(收盘价)'] = (lambda f: (lambda b: r_trail(b,f,'close')))(f)
for t in [2,3,4,5,6]:
    RULES[f'止盈挂{t}%'] = (lambda t: (lambda b: r_take(b,t)))(t)
for s0 in [0,-1,-2]:
    RULES[f'止损{s0}%'] = (lambda s0: (lambda b: r_stop(b,s0)))(s0)
for t,f in [(3,1),(4,1),(4,1.5),(5,1.5),(6,2),(8,2)]:
    RULES[f'止盈{t}%+移动{f}%'] = (lambda t,f: (lambda b: r_combo(b,t,f)))(t,f)
    RULES[f'冲高{t}%后移动{f}%'] = (lambda t,f: (lambda b: r_take_then_trail(b,t,f)))(t,f)

def apply(fn, b):
    try: return fn(b)
    except Exception: return b[-1]['c']

# ---- 全样本 ----
print('='*72)
print('全样本69笔 · 规则排名(修正执行价)')
print('='*72)
allres={name:stat([apply(fn,s['bars']) for s in S]) for name,fn in RULES.items()}
for name,v in sorted(allres.items(),key=lambda kv:-kv[1]['avg'])[:15]:
    print(f"  {name:<28} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}% 总{v['total']:>7}%")

# ---- 逐档穷举最优 ----
print('\n'+'='*72)
print('按高开档位 · 穷举最优卖出规则')
print('='*72)
BUCKETS=['低开','平开','2-4%','4-6%','>=6%']
bucket_best={}
for bkt in BUCKETS:
    sub=[s for s in S if s['bucket']==bkt]
    if not sub: continue
    rr={name:stat([apply(fn,s['bars']) for s in sub]) for name,fn in RULES.items()}
    top=sorted(rr.items(),key=lambda kv:-kv[1]['avg'])[:6]
    bucket_best[bkt]={'n':len(sub),'ranking':[{'name':n,**v} for n,v in top],
                      'open':stat([s['bars'][0]['o'] for s in sub]),
                      'close':stat([s['bars'][-1]['c'] for s in sub])}
    print(f"\n【{bkt}】n={len(sub)}  开盘卖{stat([s['bars'][0]['o'] for s in sub])['avg']:>6}% 收盘卖{stat([s['bars'][-1]['c'] for s in sub])['avg']:>6}%")
    for name,v in top:
        print(f"    {name:<28} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}%")

# ---- 按连板分组 ----
print('\n'+'='*72)
print('按连板/未连板 · 穷举最优')
print('='*72)
lian_best={}
for tag,cond in [('连板',True),('未连板',False)]:
    sub=[s for s in S if s['is_lian']==cond]
    rr={name:stat([apply(fn,s['bars']) for s in sub]) for name,fn in RULES.items()}
    top=sorted(rr.items(),key=lambda kv:-kv[1]['avg'])[:5]
    lian_best[tag]={'n':len(sub),'ranking':[{'name':n,**v} for n,v in top]}
    print(f"\n【{tag}】n={len(sub)}")
    for name,v in top:
        print(f"    {name:<28} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}%")

# ---- 组合最优策略：每档取该档最优可执行规则(排除上限) ----
exec_rules={k:v for k,v in RULES.items() if '上限' not in k}
print('\n'+'='*72)
print('组合策略：每档取该档最优可执行规则')
print('='*72)
assign={}
for bkt in BUCKETS:
    sub=[s for s in S if s['bucket']==bkt]
    rr={name:stat([apply(fn,s['bars']) for s in sub]) for name,fn in exec_rules.items()}
    best=max(rr.items(),key=lambda kv:kv[1]['avg'])
    assign[bkt]={'rule':best[0], 'stat':best[1]}
    print(f"  {bkt:<6} -> {best[0]:<28} 均{best[1]['avg']:>6}%")

# 应用组合
def combo_apply(s):
    fn=exec_rules[assign[s['bucket']]['rule']]
    return apply(fn,s['bars'])
combo_stat=stat([combo_apply(s) for s in S])
print(f"\n  组合整体: 均{combo_stat['avg']}% 胜率{combo_stat['win_rate']}% 总{combo_stat['total']}%")
print(f"  对比开盘卖: 均{allres['开盘卖']['avg']}% 胜率{allres['开盘卖']['win_rate']}%")

# 逐笔(组合)
detail=[]
for s in S:
    b=s['bars']
    detail.append({
        'code':s['code'],'name':s['name'],'date':s['date'],'t1':s['t1'],
        'bucket':s['bucket'],'rank':s['rank'],'slot':s['slot'],'buy':s['buy'],'limit':s['limit'],
        'open':b[0]['o'],'close':b[-1]['c'],'high':max(x['h'] for x in b),'low':min(x['l'] for x in b),
        'high_time':b[max(range(len(b)),key=lambda i:b[i]['h'])]['t'],
        'best_rule':assign[s['bucket']]['rule'],'combo_sell':round(combo_apply(s),2),
        'open_sell':b[0]['o'],'is_lian':s['is_lian'],
        'idx_above_ma20':s['idx_above_ma20'],'day_lian_count':s['day_lian_count'],
    })

out={
 'meta':{'n':len(S),'start':min(s['date'] for s in S),'end':max(s['date'] for s in S),
         'data':'新浪15分钟K线 T+1日16根','limit':'1分钟线仅最近5交易日,无法覆盖三个月;15分钟为可用最高粒度'},
 'all_ranking':[{'name':n,**v} for n,v in sorted(allres.items(),key=lambda kv:-kv[1]['avg'])],
 'bucket_best':bucket_best,'lian_best':lian_best,'assign':assign,
 'combo_stat':combo_stat,'open_stat':allres['开盘卖'],'close_stat':allres['收盘卖'],
 'detail':detail,'samples':S,
}
json.dump(out,open(os.path.join(BASE,'minute15_optimize2_result.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
print('\n[OK] 已写出 minute15_optimize2_result.json')
