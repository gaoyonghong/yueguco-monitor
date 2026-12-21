# -*- coding: utf-8 -*-
"""
前两只首板 T+1 分时交易收益率研究
基于69笔样本(每日rank1/2首板)的15分钟分时路径(9:45-15:00, 16根)
聚焦: 分时段收益演化 / 交易方案收益率矩阵 / 博弈连板收益验证 / 执行价敏感性 / 稳健性
输出: data/minute_trade_result.json
"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
S = json.load(open(os.path.join(BASE, 'minute15_samples.json'), encoding='utf-8'))
TIMES = ['09:45','10:00','10:15','10:30','10:45','11:00','11:15','11:30',
         '13:15','13:30','13:45','14:00','14:15','14:30','14:45','15:00']
BUCKETS = ['低开','平开','2-4%','4-6%','>=6%']
BN = 16

def avg(v): return sum(v)/len(v) if v else 0.0
def stat(vals):
    vals=[v for v in vals if isinstance(v,(int,float))]
    if not vals: return {'n':0,'avg':0.0,'win':0.0,'total':0.0,'med':0.0}
    sv=sorted(vals); n=len(vals)
    med=sv[n//2] if n%2 else (sv[n//2-1]+sv[n//2])/2
    return {'n':n,'avg':round(avg(vals),2),'win':round(sum(1 for v in vals if v>0)/n*100,1),
            'total':round(sum(vals),1),'med':round(med,2)}

def bucket_of(s): return s['bucket']

# ========== 1. 分时段收益演化曲线 ==========
# 每笔在每个时点的"持有到该时点"的收益(用该bar收盘价)
def curve(sub):
    out=[]
    for i in range(BN):
        vals=[s['bars'][i]['c'] for s in sub]
        out.append({'t':TIMES[i],'avg':round(avg(vals),2),
                    'win':round(sum(1 for v in vals if v>0)/len(vals)*100,1) if vals else 0})
    return out

curve_all=curve(S)
curve_bucket={b:curve([s for s in S if bucket_of(s)==b]) for b in BUCKETS}

# ========== 2. 日内高点/低点分布 ==========
hi_dist=defaultdict(int); lo_dist=defaultdict(int)
for s in S:
    hi_i=max(range(BN),key=lambda i:s['bars'][i]['h'])
    lo_i=min(range(BN),key=lambda i:s['bars'][i]['l'])
    hi_dist[TIMES[hi_i]]+=1; lo_dist[TIMES[lo_i]]+=1
high_dist=[{'t':t,'hi':hi_dist[t],'lo':lo_dist[t]} for t in TIMES]
hi_early=sum(hi_dist[t] for t in TIMES[:5])  # 10:45前

# ========== 3. 日内波动特征(分档) ==========
vola={}
for b in BUCKETS:
    sub=[s for s in S if bucket_of(s)==b]
    if not sub: continue
    op=[s['bars'][0]['o'] for s in sub]
    hi=[max(x['h'] for x in s['bars']) for s in sub]
    lo=[min(x['l'] for x in s['bars']) for s in sub]
    cl=[s['bars'][-1]['c'] for s in sub]
    vola[b]={'n':len(sub),'open':round(avg(op),2),'high':round(avg(hi),2),
             'low':round(avg(lo),2),'close':round(avg(cl),2),
             'fall':round(avg(hi)-avg(cl),2)}

# ========== 4. 交易方案库 ==========
def sell_open(s):      # 竞价卖(开盘价)
    return s['bars'][0]['o']

def sell_time(s, idx): # 固定时点卖(该bar收盘)
    return s['bars'][idx]['c']

def sell_trail(s, fall, mode='trigger'):
    """移动止盈: 峰值回落fall%卖出。mode: trigger=峰值-fall成交; close=回落bar收盘; mid=二者均值"""
    b=s['bars']; peak=b[0]['h']; pi=0
    for i in range(1,BN):
        if b[i]['h']>peak: peak=b[i]['h']; pi=i
        if i>pi and b[i]['l']<=peak-fall:
            trig=round(peak-fall,2); c=b[i]['c']
            if mode=='trigger': return trig
            if mode=='close': return c
            return round((trig+c)/2,2)
    return b[-1]['c']

def sell_lian(s, mode='mid'):
    """博弈连板: 封板持有; 封板后炸板->炸板那根收盘卖; 尾盘(14:45)未封板->竞价出; 一直封板->收盘"""
    b=s['bars']; lim=s['limit']*0.98
    sealed=False; broke=None
    for i in range(BN):
        if b[i]['c']>=lim: sealed=True
        elif sealed and b[i]['c']<lim and broke is None:
            broke=i  # 炸板
    if broke is not None:
        return b[broke]['c']
    if sealed:  # 一直封到收盘
        return b[-1]['c']
    return b[14]['c']  # 未封板->14:45竞价出

STRATEGIES = [
    ('竞价卖(开盘)',        lambda s: sell_open(s)),
    ('09:45卖',            lambda s: sell_time(s,0)),
    ('10:00卖',            lambda s: sell_time(s,1)),
    ('10:30卖',            lambda s: sell_time(s,3)),
    ('11:30卖',            lambda s: sell_time(s,7)),
    ('14:45卖',            lambda s: sell_time(s,14)),
    ('收盘卖',             lambda s: sell_time(s,15)),
    ('移动止盈回落0.5%',    lambda s: sell_trail(s,0.5,'mid')),
    ('移动止盈回落1.0%',    lambda s: sell_trail(s,1.0,'mid')),
    ('移动止盈回落1.5%',    lambda s: sell_trail(s,1.5,'mid')),
    ('博弈连板(封板持有)',  lambda s: sell_lian(s)),
]
rank_all=[]
for name,fn in STRATEGIES:
    rank_all.append({'name':name,**stat([fn(s) for s in S])})
rank_all.sort(key=lambda x:x['avg'],reverse=True)

# 分档 × 方案 矩阵
matrix={}
for b in BUCKETS:
    sub=[s for s in S if bucket_of(s)==b]
    matrix[b]=[]
    for name,fn in STRATEGIES:
        matrix[b].append({'name':name,**stat([fn(s) for s in sub])})
    matrix[b].sort(key=lambda x:x['avg'],reverse=True)

# ========== 5. 执行价敏感性(移动止盈0.5%) ==========
sens={}
for mode in ['trigger','mid','close']:
    sens[mode]=stat([sell_trail(s,0.5,mode) for s in S])

# ========== 6. 博弈连板专项(仅高开>=6%档 + 全样本封板组) ==========
ge6=[s for s in S if bucket_of(s)=='ge6' or bucket_of(s)=='>=6%']
def sealed_of(s): return any(x['c']>=s['limit']*0.98 for x in s['bars'])
lian_detail={
    'ge6_n':len(ge6),
    'ge6_sealed':sum(1 for s in ge6 if sealed_of(s)),
    'ge6_failed':sum(1 for s in ge6 if not sealed_of(s)),
    'all_sealed':sum(1 for s in S if sealed_of(s)),
}
for tag,sub in [('高开≥6%·封板',[s for s in ge6 if sealed_of(s)]),
                ('高开≥6%·未封',[s for s in ge6 if not sealed_of(s)]),
                ('全样本·封板',[s for s in S if sealed_of(s)])]:
    lian_detail[tag]={k:v for k,v in stat([sell_lian(s) for s in sub]).items()}
    lian_detail[tag]['n']=len(sub)
    if sub:
        lian_detail[tag]['open_avg']=round(avg([sell_open(s) for s in sub]),2)
        lian_detail[tag]['hold2d']=None  # 15分钟数据无多日, 标注

# ========== 7. 稳健性(前后半段) ==========
Ss=sorted(S,key=lambda s:s['date']); m=len(Ss)//2
seg={}
for tag,sub in [('前半段',Ss[:m]),('后半段',Ss[m:])]:
    seg[tag]={'range':[sub[0]['date'],sub[-1]['date']],'n':len(sub),
              'strategies':[]}
    for name,fn in STRATEGIES:
        seg[tag]['strategies'].append({'name':name,**stat([fn(s) for s in sub])})
    seg[tag]['strategies'].sort(key=lambda x:x['avg'],reverse=True)

# ========== 8. 逐笔明细(全策略) ==========
detail=[]
for s in S:
    row={'code':s['code'],'name':s['name'],'date':s['date'],'t1':s['t1'],
         'rank':s['rank'],'slot':s['slot'],'bucket':bucket_of(s),
         'open':round(s['bars'][0]['o'],2),
         'high':round(max(x['h'] for x in s['bars']),2),
         'low':round(min(x['l'] for x in s['bars']),2),
         'close':round(s['bars'][-1]['c'],2),
         'high_time':TIMES[max(range(BN),key=lambda i:s['bars'][i]['h'])],
         'sealed':'是' if sealed_of(s) else '否',
         'is_lian':s['is_lian'],'idx_ma20':s['idx_above_ma20'],'lian_cnt':s['day_lian_count']}
    for name,fn in STRATEGIES:
        row[name]=round(fn(s),2)
    detail.append(row)

result={
    'meta':{'n':len(S),'days':len(set(s['date'] for s in S)),
            'date_range':[min(s['date'] for s in S),max(s['date'] for s in S)],
            'times':TIMES,'buckets':BUCKETS,
            'note':'69笔每日首板前两只(rank1/2); 15分钟K线16根/日; bars为相对涨停买入价的%收益'},
    'curve_all':curve_all,'curve_bucket':curve_bucket,
    'high_dist':high_dist,'hi_early_pct':round(hi_early/len(S)*100,1),
    'vola':vola,'rank_all':rank_all,'matrix':matrix,
    'sens':sens,'lian':lian_detail,'seg':seg,'detail':detail,
    'strategy_names':[n for n,_ in STRATEGIES],
}
out=os.path.join(BASE,'minute_trade_result.json')
json.dump(result,open(out,'w',encoding='utf-8'),ensure_ascii=False,indent=1)
print('[OK] 写入',out)
print('\n=== 全样本策略排名 ===')
for r in rank_all:
    print(f'  {r["name"]:<18} 均{r["avg"]:+6.2f}% 胜率{r["win"]:>5.1f}% n={r["n"]}')
print('\n=== 执行敏感性(移动止盈0.5%) ===')
for k,v in sens.items(): print(f'  {k}: 均{v["avg"]:+.2f}% 胜率{v["win"]}%')
print('\n=== 博弈连板 ===')
print(' ',json.dumps(lian_detail,ensure_ascii=False)[:600])
