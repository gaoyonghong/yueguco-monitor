# -*- coding: utf-8 -*-
"""最终策略：稳健执行假设 + 低开修正 + 样本外分段验证"""
import json, os
from collections import defaultdict

BASE=os.path.dirname(os.path.abspath(__file__))
S=json.load(open(os.path.join(BASE,'minute15_samples.json'),encoding='utf-8'))

def stat(vals):
    if not vals:return {'n':0,'win':0,'win_rate':0.0,'avg':0.0,'total':0.0}
    w=sum(1 for v in vals if v>0)
    return {'n':len(vals),'win':w,'win_rate':round(w/len(vals)*100,1),
            'avg':round(sum(vals)/len(vals),2),'total':round(sum(vals),2)}

def trail_sell(b,fall=0.5,exec_mode='trigger'):
    """移动止盈:峰值回落fall卖。执行价: trigger=触发价(乐观) / close=该根收盘(保守) / mid=两者均值"""
    peak=b[0]['o'];peak_i=0
    for i,x in enumerate(b):
        if x['h']>peak:peak=x['h'];peak_i=i
        if i>peak_i and x['l']<=peak-fall:
            trig=round(peak-fall,2)
            if exec_mode=='trigger':return trig
            if exec_mode=='close':return x['c']
            return round((trig+x['c'])/2,2)
    return b[-1]['c']

def strategy(s,fall=0.5,exec_mode='trigger',low_mode='open'):
    b=s['bars'];o=b[0]['o']
    if o<0:  # 低开:竞价卖 或 止损0
        return b[0]['o'] if low_mode=='open' else 0.0
    return trail_sell(b,fall,exec_mode)

# ===== 执行假设敏感性 =====
print('='*72)
print('执行价假设敏感性(移动止盈回落0.5%, 低开竞价卖)')
print('='*72)
exec_sens={}
for mode in ['trigger','mid','close']:
    vals=[strategy(s,0.5,mode,'open') for s in S]
    exec_sens[mode]=stat(vals)
    print(f"  {mode:<8} 均{stat(vals)['avg']:>6}% 胜率{stat(vals)['win_rate']:>5}% 总{stat(vals)['total']:>7}%")

# ===== 低开处理 =====
print('\n低开档(26笔)处理对比:')
low=[s for s in S if s['bars'][0]['o']<0]
for tag,fn in [('竞价卖',lambda b:b[0]['o']),('止损0%',lambda b:0.0),('收盘卖',lambda b:b[-1]['c']),('移动止盈0.5%',lambda b:trail_sell(b,0.5,'trigger'))]:
    v=stat([fn(s['bars']) for s in low]);print(f"  {tag:<14} 均{v['avg']:>6}% 胜率{v['win_rate']:>5}%")

# ===== 最终策略(保守执行假设 mid) =====
print('\n'+'='*72)
print('最终策略: 低开竞价卖 + 其余移动止盈回落0.5%')
print('='*72)
FINAL_EXEC='mid'
final_vals=[strategy(s,0.5,FINAL_EXEC,'open') for s in S]
final_stat=stat(final_vals)
print(f"  全样本(保守mid): 均{final_stat['avg']}% 胜率{final_stat['win_rate']}% 总{final_stat['total']}%")
print(f"  对比: 开盘卖{stat([s['bars'][0]['o'] for s in S])['avg']}% / 收盘卖{stat([s['bars'][-1]['c'] for s in S])['avg']}%")

# ===== 分段验证(时间前半 vs 后半) =====
print('\n'+'='*72)
print('样本外分段验证(按日期前后半)')
print('='*72)
S_sorted=sorted(S,key=lambda s:s['date'])
mid=len(S_sorted)//2
seg={}
for tag,seg_s in [('前半段',S_sorted[:mid]),('后半段',S_sorted[mid:])]:
    fin=stat([strategy(s,0.5,FINAL_EXEC,'open') for s in seg_s])
    op=stat([s['bars'][0]['o'] for s in seg_s])
    cl=stat([s['bars'][-1]['c'] for s in seg_s])
    seg[tag]={'n':len(seg_s),'final':fin,'open':op,'close':cl,
              'range':[seg_s[0]['date'],seg_s[-1]['date']]}
    print(f"  {tag}({seg_s[0]['date']}~{seg_s[-1]['date']}) n={len(seg_s)}")
    print(f"    最终策略{fin['avg']:>6}% (胜率{fin['win_rate']}%) | 开盘卖{op['avg']:>6}% | 收盘卖{cl['avg']:>6}%")

# ===== 分档最终表现 =====
print('\n'+'='*72)
print('最终策略分档表现(保守mid)')
print('='*72)
BUCKETS=['低开','平开','2-4%','4-6%','>=6%']
bucket_final={}
for bkt in BUCKETS:
    sub=[s for s in S if s['bucket']==bkt]
    fin=stat([strategy(s,0.5,FINAL_EXEC,'open') for s in sub])
    op=stat([s['bars'][0]['o'] for s in sub])
    cl=stat([s['bars'][-1]['c'] for s in sub])
    bucket_final[bkt]={'n':len(sub),'final':fin,'open':op,'close':cl}
    print(f"  {bkt:<6} n={len(sub):<3} 最终{fin['avg']:>6}% 开盘{op['avg']:>6}% 收盘{cl['avg']:>6}% 胜率{fin['win_rate']:>5}%")

# ===== 逐笔明细 =====
detail=[]
for s in S:
    b=s['bars']
    detail.append({
        'code':s['code'],'name':s['name'],'date':s['date'],'t1':s['t1'],
        'bucket':s['bucket'],'rank':s['rank'],'slot':s['slot'],'buy':s['buy'],'limit':s['limit'],
        'open':b[0]['o'],'close':b[-1]['c'],'high':max(x['h'] for x in b),'low':min(x['l'] for x in b),
        'high_time':b[max(range(len(b)),key=lambda i:b[i]['h'])]['t'],
        'final_sell':round(strategy(s,0.5,FINAL_EXEC,'open'),2),
        'open_sell':b[0]['o'],'close_sell':b[-1]['c'],
        'is_lian':s['is_lian'],'idx_above_ma20':s['idx_above_ma20'],'day_lian_count':s['day_lian_count'],
    })

out={
 'meta':{'n':len(S),'start':min(s['date'] for s in S),'end':max(s['date'] for s in S),
         'data':'新浪15分钟K线 T+1日16根','exec_assumption':'mid(触发价与收盘价均值,规避前视偏差)',
         'limit':'1分钟仅最近5交易日,无法覆盖3个月;15分钟为可用最高粒度;移动止盈在15分钟K线内按触发价/收盘价均值近似'},
 'exec_sens':exec_sens,'final_stat':final_stat,'seg':seg,
 'bucket_final':bucket_final,'detail':detail,
 'open_stat':stat([s['bars'][0]['o'] for s in S]),
 'close_stat':stat([s['bars'][-1]['c'] for s in S]),
 'samples':S,
}
json.dump(out,open(os.path.join(BASE,'minute15_final_result.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
print('\n[OK] 已写出 minute15_final_result.json')
