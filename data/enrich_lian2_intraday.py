# -*- coding: utf-8 -*-
"""
为连板数据集补充：
  A. 分时封板质量(5分钟, 覆盖60笔): 首封时间/开板次数/守板占比/封板放量/早盘量能
  B. 二板风险(日线, 全样本): 次日冲高回落幅度、二板买入后炸板率、次日振幅
"""
import json, os, struct
from collections import defaultdict
BASE=os.path.dirname(os.path.abspath(__file__))
D=json.load(open(os.path.join(BASE,'lian2_dataset_scored.json'),encoding='utf-8'))
M5=json.load(open(os.path.join(BASE,'minute5_onemonth.json'),encoding='utf-8'))

# ---------- A. 分时封板质量 ----------
def min_of(hhmm):
    try:
        p=hhmm.split(':'); return int(p[0])*60+int(p[1])
    except: return 0

def intraday_quality(t):
    code,date=t['code'],t['date'].replace('-','')
    bars=M5.get(code,[])
    day=[b for b in bars if b['day'][:10].replace('-','')==date]
    if not day: return None
    limit=t['buy']  # 涨停价
    # 用收盘价判断触板(允许0.2%)
    thr=limit*0.998
    total=len(day)
    touch_idx=[i for i,b in enumerate(day) if float(b['high'])>=thr]
    if not touch_idx: return None
    first=touch_idx[0]
    first_time=day[first]['day'][11:16]
    first_min=min_of(first_time)
    # 开板次数: 触板后收盘价跌破涨停的次数
    breaks=0; in_break=False
    for i in range(first,total):
        c=float(day[i]['close'])
        if c<thr and not in_break: breaks+=1; in_break=True
        elif c>=thr: in_break=False
    # 守板占比: 触板后收盘封在涨停的bar占比
    post=day[first:]
    hold=sum(1 for b in post if float(b['close'])>=thr)
    hold_ratio=hold/len(post)*100 if post else 0
    # 封板放量倍数: 首封bar量 / 前10bar均量
    if first>0 and first<len(day):
        v0=float(day[first]['volume'])
        vprev=sum(float(b['volume']) for b in day[max(0,first-10):first])/max(1,len(day[max(0,first-10):first]))
        seal_volx=v0/vprev if vprev>0 else 0
    else: seal_volx=0
    # 早盘成交占比: 前6根(9:35-10:00)成交额 / 全天
    amt_all=sum(float(b.get('amount') or 0) for b in day)
    amt_early=sum(float(b.get('amount') or 0) for b in day[:6])
    early_ratio=amt_early/amt_all*100 if amt_all>0 else 0
    # 尾盘是否封住
    last_close=float(day[-1]['close'])
    sealed_end=1 if last_close>=thr else 0
    return {'first_time_5m':first_time,'first_min':first_min,'breaks':breaks,
            'hold_ratio':round(hold_ratio,1),'seal_volx':round(seal_volx,2),
            'early_ratio':round(early_ratio,1),'sealed_end':sealed_end,'m5_bars':total}

cnt=0
for t in D:
    q=intraday_quality(t)
    if q:
        t.update(q); cnt+=1
    else:
        t['first_time_5m']=''; t['m5_bars']=0

print('分时数据覆盖:',cnt,'/',len(D))

# ---------- B. 二板风险(日线) ----------
# 读取次日及后续日线, 计算: 次日冲高回落、二板买入后表现
def read_day(code,setcode):
    mk='sh' if str(setcode)=='1' else ('bj' if str(setcode)=='2' else 'sz')
    p='D:/new_tdx/vipdoc/%s/lday/%s%s.day'%(mk,mk,code)
    if not os.path.exists(p): return {}
    data=open(p,'rb').read(); out={}
    for i in range(len(data)//32):
        d=struct.unpack('<IIIIIIII',data[i*32:(i+1)*32])
        if 19900000<d[0]<20991231:
            out[d[0]]={'open':d[1]/100,'high':d[2]/100,'low':d[3]/100,'close':d[4]/100}
    return out
# setcode映射
pool=json.load(open(os.path.join(BASE,'yueguco_pool.json'),encoding='utf-8'))
sc_map={s['code']:s['setcode'] for s in pool}
for c in ['301172','301236','603893']: sc_map[c]='0' if c.startswith('3') else '1'

day_cache={}
for t in D:
    code=t['code']
    if code not in day_cache: day_cache[code]=read_day(code,sc_map.get(code,'0'))
    recs=day_cache[code]
    date=int(t['date'])
    dates=sorted(recs.keys())
    if date not in dates: continue
    i=dates.index(date)
    if i+1>=len(dates): continue
    d1=recs[dates[i+1]]  # 次日(二板日)
    buy2=t['buy']  # 首板涨停价买入
    # 次日冲高回落: (最高-收盘)/最高
    fall=(d1['high']-d1['close'])/d1['high']*100 if d1['high']>0 else 0
    t['d1_fall_from_high']=round(fall,1)
    # 次日振幅
    amp=(d1['high']-d1['low'])/t['buy']*100 if t['buy']>0 else 0
    t['d1_amplitude']=round(amp,1)
    # 次日是否触及二板涨停(盘中)
    lim=t['limit']/100
    d1_limit=t['buy']*(1+lim)
    t['d1_touch_2board']=1 if d1['high']>=d1_limit*0.998 else 0
    # 二板是否封住(收盘涨停)
    t['d1_sealed_2board']=1 if d1['close']>=d1_limit*0.998 else 0
    # 二板炸板: 盘中触及但未封住
    t['d1_broken_2board']=1 if (t['d1_touch_2board'] and not t['d1_sealed_2board']) else 0
    # 二板买入(次日涨停价)后T+1收益(第三日开盘)
    if i+2<len(dates):
        d2=recs[dates[i+2]]
        t['d2_open_ret_from_2board']=round((d2['open']-d1_limit)/d1_limit*100,2)
    else:
        t['d2_open_ret_from_2board']=None

# ---------- 二板风险统计 ----------
touch=[t for t in D if t.get('d1_touch_2board')]
seal=[t for t in D if t.get('d1_sealed_2board')]
broken=[t for t in D if t.get('d1_broken_2board')]
print('\n=== 二板风险(次日) ===')
print('触及二板:',len(touch),'封住:',len(seal),'炸板:',len(broken),'炸板率: %.1f%%'%(len(broken)/len(touch)*100 if touch else 0))
rets=[t['d2_open_ret_from_2board'] for t in seal if t.get('d2_open_ret_from_2board') is not None]
if rets: print('二板封住后T+1开盘均收益: %+.2f%%'%(sum(rets)/len(rets)))

# ---------- 分时封板质量 x 连板率 ----------
print('\n=== 分时守板占比 x 连板率(有分时样本) ===')
sub=[t for t in D if t.get('m5_bars') and not t.get('pending')]
for label,fn in [('守板≥90%',lambda t:t['hold_ratio']>=90),('守板50-90%',lambda t:50<=t['hold_ratio']<90),('守板<50%',lambda t:t['hold_ratio']<50)]:
    g=[t for t in sub if fn(t)]
    if g: print('  %-12s n=%2d 连板%2d %.1f%%'%(label,len(g),sum(t['is_lian'] for t in g),sum(t['is_lian'] for t in g)/len(g)*100))
print('\n=== 开板次数 x 连板率 ===')
for label,fn in [('0次开板',lambda t:t['breaks']==0),('1次开板',lambda t:t['breaks']==1),('≥2次开板',lambda t:t['breaks']>=2)]:
    g=[t for t in sub if fn(t)]
    if g: print('  %-12s n=%2d 连板%2d %.1f%%'%(label,len(g),sum(t['is_lian'] for t in g),sum(t['is_lian'] for t in g)/len(g)*100))

json.dump(D,open(os.path.join(BASE,'lian2_dataset_enriched.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
print('\n保存 lian2_dataset_enriched.json')
