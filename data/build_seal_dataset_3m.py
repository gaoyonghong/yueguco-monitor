# -*- coding: utf-8 -*-
"""
三个月版：首板封板/炸板数据集（15分钟分时 + 日线）
====================================================
样本：近三月(2026-08-27~12-21, 76交易日) 月股池125只 全部「触及涨停」事件
粒度：15分钟（新浪 scale=15 datalen=1023；5分钟仅覆盖22日、东财不可用）
口径与 build_seal_dataset.py 一致，仅数据源换成15分钟、秒板阈值<=10:00(首根09:45)。
输出 seal_dataset_3m.json
"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
def load(n): return json.load(open(os.path.join(BASE,n),encoding='utf-8'))

POOL = load('pool_current.json')
NAME = {s['code']:s['name'] for s in POOL}
M15 = load('minute15_3month.json')
DAY = load('daily_network.json')   # 日线(8-21~12-21, 81天)
IDX = load('index_sh_daily.json')  # 指数(60天) —— 需扩展
DS1M = load('seal_dataset.json')   # 一月版，用于对齐指数口径参考

STYLE_KW = ['疑似减持','减持','久不分红','连续亏损','破增发','破发','破净','基金减仓','基金增仓',
 '专精特新','中报预增','中报首亏','中报扭亏','年报','季报','风险提示','小盘股','中盘股','大盘股','微盘股',
 '超跌','高市净率','低市净率','高市盈率','低市盈率','股东户数','私募重仓','社保重仓','QFII','重仓',
 '控制权变更','定增','增发','回购','股权激励','中证500','上证50','沪深300','中证1000','标普','富时',
 'MSCI','融资融券','深股通','沪股通','一字','连板','昨日','受限','预增','预亏','扭亏','首亏','成长','价值','绩优','ST股']
def is_style(nm): return any(k in nm for k in STYLE_KW)
BM = load('board_members.json')
code2boards=defaultdict(list); board2codes=defaultdict(set)
for code,bs in BM.items():
    for b in bs:
        nm=b['name']
        if is_style(nm): continue
        code2boards[code].append(nm); board2codes[nm].add(code)

def f(x):
    try: return float(x)
    except: return 0.0
def limit_rate(code,name=''):
    if code.startswith(('300','301','688','689')): return 0.20
    if 'ST' in name: return 0.05
    return 0.10

# 日线：date为int YYYYMMDD -> 统一 'YYYY-MM-DD'
day_sorted={}; prev_close={}
for code,bars in DAY.items():
    sb=[]
    for b in bars:
        d=b['date']; ds=f'{d//10000:04d}-{d//100%100:02d}-{d%100:02d}'
        sb.append({'day':ds,'open':b.get('open',0),'high':b.get('high',0),'low':b.get('low',0),
                   'close':b.get('close',0),'volume':b.get('vol',0),'amount':b.get('amount',0)})
    sb.sort(key=lambda x:x['day']); day_sorted[code]=sb
    for i in range(1,len(sb)):
        prev_close[(code,sb[i]['day'])]=f(sb[i-1]['close'])

# 大盘：优先用指数文件，不足日期用个股池涨幅中位数近似
idx_sorted=sorted(IDX,key=lambda x:x['day'])
idx_closes=[f(b['close']) for b in idx_sorted]
idx_info={}
for i,b in enumerate(idx_sorted):
    d=b['day'][:10]; c=f(b['close']); pc=idx_closes[i-1] if i>0 else c
    ma20=sum(idx_closes[max(0,i-19):i+1])/len(idx_closes[max(0,i-19):i+1])
    idx_info[d]={'chg':round((c-pc)/pc*100,2),'above20':c>ma20,'ma20':round(ma20,1)}

# 15分钟按日
m15_byday={}
for code,bars in M15.items():
    dd=defaultdict(list)
    for b in bars: dd[b['day'][:10]].append(b)
    for d in dd: dd[d].sort(key=lambda x:x['day'])
    m15_byday[code]=dd

def hm(daystr):
    h,m=daystr[11:16].split(':'); return int(h)*60+int(m)
def tstr(daystr): return daystr[11:16]

# 当日全池涨幅
chg_by_day=defaultdict(dict)
for code,dd in m15_byday.items():
    for d,bars in dd.items():
        pc=prev_close.get((code,d))
        if pc and bars: chg_by_day[d][code]=round((f(bars[-1]['close'])-pc)/pc*100,2)

# 大盘近似（指数文件未覆盖的日期，用全池涨幅中位数）
market_med={d:round(sorted(v.values())[len(v)//2],2) for d,v in chg_by_day.items() if v}

def best_board(code,d):
    bds=code2boards.get(code,[])
    if not bds: return {'board':'','b_zt':0,'b_up5':0,'b_avgchg':0,'b_n':0}
    def score(b): return sum(1 for c in board2codes[b] if c in chg_by_day[d])
    best=sorted(bds,key=score,reverse=True)[0]
    codes=[c for c in board2codes[best] if c in chg_by_day[d]]
    if not codes: return {'board':best,'b_zt':0,'b_up5':0,'b_avgchg':0,'b_n':0}
    chgs=[chg_by_day[d][c] for c in codes]
    return {'board':best,'b_zt':sum(1 for x in chgs if x>=9.5),'b_up5':sum(1 for x in chgs if x>=5),
            'b_avgchg':round(sum(chgs)/len(chgs),2),'b_n':len(codes)}

def daily_features(code,d):
    bars=day_sorted.get(code,[])
    idx=next((i for i,b in enumerate(bars) if b['day']==d),None)
    if idx is None or idx<1: return {}
    lr=limit_rate(code,NAME.get(code,''))
    up_days=[]
    for i in range(1,idx+1):
        pc=f(bars[i-1]['close'])
        if f(bars[i]['high'])>=round(pc*(1+lr),2)*0.995: up_days.append(bars[i]['day'])
    lian=1
    for k in range(1,6):
        pd=bars[idx-k]['day']
        if pd in up_days: lian+=1
        else: break
    up20=sum(1 for ud in up_days if ud>=bars[max(0,idx-20)]['day'])
    win=bars[max(0,idx-59):idx]
    his=[f(b['high']) for b in win]; los=[f(b['low']) for b in win]
    cur=f(bars[idx-1]['close'])
    pos60=round((cur-min(los))/(max(his)-min(los))*100,1) if max(his)>min(los) else 50
    win20=[f(b['close']) for b in bars[max(0,idx-20):idx]]
    ma20=sum(win20)/len(win20) if win20 else cur
    bias=round((cur-ma20)/ma20*100,1)
    v5=[f(b['volume']) for b in bars[max(0,idx-6):idx-1]]
    v5m=sum(v5)/len(v5) if v5 else f(bars[idx-1]['volume'])
    volratio_prev=round(f(bars[idx-1]['volume'])/v5m,2) if v5m else 1.0
    return {'lian':lian,'up20':up20,'up60':len(up_days),'pos60':pos60,'bias20':bias,'volratio_prev':volratio_prev}

samples=[]
for code in [s['code'] for s in POOL]:
    name=NAME.get(code,code); lr=limit_rate(code,name)
    for d,bars in m15_byday[code].items():
        pc=prev_close.get((code,d))
        if not pc or pc<=0 or len(bars)<10: continue
        zt=round(pc*(1+lr),2)
        touch_i=next((i for i,b in enumerate(bars) if f(b['high'])>=zt*0.995),None)
        if touch_i is None: continue
        ft_min=hm(bars[touch_i]['day'])
        close=f(bars[-1]['close']); sealed=close>=zt*0.985
        # 分时特征
        amt_all=sum(f(b['amount']) for b in bars); vol_all=sum(f(b['volume']) for b in bars)
        early=[b for b in bars if hm(b['day'])<=600]
        amt_early=sum(f(b['amount']) for b in early)
        open_p=f(bars[0]['open']); open_chg=round((open_p-pc)/pc*100,2)
        early_max_chg=round((max(f(b['high']) for b in early)-pc)/pc*100,2) if early else open_chg
        early_close_chg=round((f(early[-1]['close'])-pc)/pc*100,2) if early else open_chg
        day_amt_avg=amt_all/len(bars)
        seal_vol_x=round(f(bars[touch_i]['amount'])/day_amt_avg,2) if day_amt_avg else 1.0
        after=bars[touch_i:]
        hold_bars=sum(1 for b in after if f(b['close'])>=zt*0.985)
        hold_ratio=round(hold_bars/len(after),2); hold_min=hold_bars*15
        breaks=0; prev_above=True
        for b in after:
            above=f(b['close'])>=zt*0.985
            if prev_above and not above: breaks+=1
            prev_above=above
        early_amt_ratio=round(amt_early/amt_all*100,1) if amt_all else 0
        di=next((i for i,b in enumerate(day_sorted[code]) if b['day']==d),None)
        d1vol=f(day_sorted[code][di-1]['volume']) if di and di>=1 else 0
        day_volratio=round(vol_all/d1vol,2) if d1vol else 1.0
        df=daily_features(code,d)
        mk=idx_info.get(d,{})
        mchg=mk.get('chg',market_med.get(d,0))
        mabove=mk.get('above20',mchg>0)
        bl=best_board(code,d)
        samples.append({
            'code':code,'name':name,'date':d,'label':'封稳' if sealed else '炸板',
            'sealed':1 if sealed else 0,'limitPrice':zt,'prevClose':pc,'close':close,
            'firstTouch':tstr(bars[touch_i]['day']),'firstTouchMin':ft_min,
            'isSecond':1 if ft_min<=600 else 0,'fallFromLimit':round((zt-close)/zt*100,2),
            'openChg':open_chg,'earlyMaxChg':early_max_chg,'earlyCloseChg':early_close_chg,
            'sealVolX':seal_vol_x,'holdRatio':hold_ratio,'holdMin':hold_min,'breaks':breaks,
            'earlyAmtRatio':early_amt_ratio,'dayVolRatio':day_volratio,
            'marketChg':mchg,'marketAbove20':1 if mabove else 0,'marketProxy':d not in idx_info,
            **df,**bl
        })

out=os.path.join(BASE,'seal_dataset_3m.json')
json.dump(samples,open(out,'w',encoding='utf-8'),ensure_ascii=False,indent=1)
from collections import Counter
sec=[s for s in samples if s['isSecond']==1]
print('总触板事件',len(samples),'日期',min(s['date'] for s in samples),'~',max(s['date'] for s in samples))
print('标签分布',dict(Counter(s['label'] for s in samples)))
print('秒板(10点前)',len(sec),dict(Counter(s['label'] for s in sec)))
print('输出',out)
