# -*- coding: utf-8 -*-
"""
三个月版：10点前秒板炸板 深度复盘（15分钟线视角）
====================================================
样本：近三月(2026-09-15~12-21) 月股池125只 秒板155例（炸板48/封稳107）
粒度：15分钟（新浪 scale=15，覆盖76交易日；5分钟仅22日、东财不可用）
口径与 analyze_secondboard_break.py 一致，bar粒度15分钟。
输出 secondboard_break_analysis_3m.json
"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
def load(n): return json.load(open(os.path.join(BASE,n),encoding='utf-8'))

M15 = load('minute15_3month.json')
DAY = load('daily_network.json')
IDX = load('index_sh_daily.json')
DS = load('seal_dataset_3m.json')
BM = load('board_members.json')

STYLE_KW = ['疑似减持','减持','久不分红','连续亏损','破增发','破发','破净','基金减仓','基金增仓',
 '专精特新','中报预增','中报首亏','中报扭亏','年报','季报','风险提示','小盘股','中盘股','大盘股','微盘股',
 '超跌','高市净率','低市净率','高市盈率','低市盈率','股东户数','私募重仓','社保重仓','QFII','重仓',
 '控制权变更','定增','增发','回购','股权激励','中证500','上证50','沪深300','中证1000','标普','富时',
 'MSCI','融资融券','深股通','沪股通','一字','连板','昨日','受限','预增','预亏','扭亏','首亏','成长','价值','绩优','ST股']
def is_style(nm): return any(k in nm for k in STYLE_KW)
code2boards=defaultdict(list); board2codes=defaultdict(set)
for code,bs in BM.items():
    for b in bs:
        nm=b['name']
        if is_style(nm): continue
        code2boards[code].append(nm); board2codes[nm].add(code)

def f(x):
    try: return float(x)
    except: return 0.0
def hm(daystr):
    h,m=daystr[11:16].split(':'); return int(h)*60+int(m)
def tstr(daystr): return daystr[11:16]

# 15分钟按日
m15_byday={}
for code,bars in M15.items():
    dd=defaultdict(list)
    for b in bars: dd[b['day'][:10]].append(b)
    for d in dd: dd[d].sort(key=lambda x:x['day'])
    m15_byday[code]=dd

# 大盘
idx_sorted=sorted(IDX,key=lambda x:x['day'])
idx_closes=[f(b['close']) for b in idx_sorted]
idx_info={}
for i,b in enumerate(idx_sorted):
    d=b['day'][:10]; c=f(b['close']); pc=idx_closes[i-1] if i>0 else c
    ma20=sum(idx_closes[max(0,i-19):i+1])/len(idx_closes[max(0,i-19):i+1])
    idx_info[d]={'chg':round((c-pc)/pc*100,2),'above20':c>ma20,'close':round(c,1)}

def replay(code,d,s):
    bars=m15_byday[code].get(d,[])
    zt=s['limitPrice']; pc=s['prevClose']
    if not bars: return None
    touch_i=next((i for i,b in enumerate(bars) if f(b['high'])>=zt*0.995),0)
    tb=bars[touch_i]
    touch_closed_seal=f(tb['close'])>=zt*0.985
    day_amt_avg=sum(f(b['amount']) for b in bars)/len(bars) if bars else 0
    seal_vol_x=round(f(tb['amount'])/day_amt_avg,2) if day_amt_avg else 1.0
    after=bars[touch_i:]
    hold_bars=0; first_break_i=None
    for j,b in enumerate(after):
        if f(b['close'])>=zt*0.985: hold_bars+=1
        elif first_break_i is None and j>0: first_break_i=touch_i+j
    break_vol_x=None; break_time=None
    if first_break_i is not None:
        bb=bars[first_break_i]; break_time=tstr(bb['day'])
        break_vol_x=round(f(bb['amount'])/day_amt_avg,2) if day_amt_avg else None
    reseals=0; prev_above=True
    for b in after:
        above=f(b['close'])>=zt*0.985
        if above and not prev_above: reseals+=1
        prev_above=above
    nxt=bars[touch_i+1] if touch_i+1<len(bars) else None
    next_drop=round((f(tb['close'])-f(nxt['close']))/f(tb['close'])*100,2) if nxt else 0
    post=bars[touch_i+1:]
    post_low=min((f(b['low']) for b in post),default=f(tb['close']))
    fall_from_seal=round((zt-post_low)/zt*100,2)
    close=f(bars[-1]['close'])
    lo_all=min(f(b['low']) for b in bars); hi_all=max(f(b['high']) for b in bars)
    close_pos=round((close-lo_all)/(hi_all-lo_all)*100,1) if hi_all>lo_all else 50
    timeline=[]
    for k in range(touch_i,min(len(bars),touch_i+8)):
        b=bars[k]
        timeline.append({'t':tstr(b['day']),'o':round(f(b['open']),2),'h':round(f(b['high']),2),
                         'l':round(f(b['low']),2),'c':round(f(b['close']),2),
                         'amt':round(f(b['amount'])/1e4,0),'seal':f(b['close'])>=zt*0.985})
    return {'firstTouch':s['firstTouch'],'firstTouchMin':s['firstTouchMin'],
            'touchClosedSeal':touch_closed_seal,'sealVolX':seal_vol_x,
            'holdMin':hold_bars*15,'holdRatio':round(hold_bars/len(after),2),
            'breakTime':break_time,'breakVolX':break_vol_x,'reseals':reseals,
            'nextDrop':next_drop,'fallFromSeal':fall_from_seal,'closePos':close_pos,
            'close':close,'fallFromLimit':s['fallFromLimit'],
            'chgClose':round((close-pc)/pc*100,2),'timeline':timeline}

def risk_score(s,rp=None):
    """权重按三个月样本因子IC校准（|IC|排序）：
       守板占比0.938 / 开板次数0.616 / 首触承接倍0.572 / 板块涨停0.452 /
       板块均涨0.205 / 全天量比0.192 / 大盘0.113 / 位置≈0(降为观察项)"""
    score=0.0; factors=[]
    v=s.get('holdRatio',0); pts=(1-min(1,max(0,v)))*32
    score+=pts; factors.append({'k':'守板占比','v':v,'pts':round(pts,1),'dir':'越低越险'})
    v=s.get('breaks',0); pts=min(1,v/3)*20
    score+=pts; factors.append({'k':'开板次数','v':v,'pts':round(pts,1),'dir':'越多越险'})
    svx=(rp or {}).get('sealVolX',s.get('sealVolX',0))
    pts=max(0,(10-min(10,svx))/10)*18  # 承接倍越低越险(10x->0分, 0x->18分)
    score+=pts; factors.append({'k':'首触承接倍','v':svx,'pts':round(pts,1),'dir':'越低越险'})
    v=s.get('b_zt',0); pts=max(0,(3-min(3,v))/3)*15
    score+=pts; factors.append({'k':'板块涨停家数','v':v,'pts':round(pts,1),'dir':'越少越险'})
    v=s.get('b_avgchg',0); pts=min(1,max(0,(4-v)/6))*7
    score+=pts; factors.append({'k':'板块平均涨幅','v':v,'pts':round(pts,1),'dir':'越低越险'})
    v=s.get('dayVolRatio',0); pts=min(1,max(0,(v-2)/3))*6
    score+=pts; factors.append({'k':'全天量比','v':v,'pts':round(pts,1),'dir':'越高越险'})
    v=s.get('marketChg',0); pts=min(1,max(0,(1-v)/2))*4
    score+=pts; factors.append({'k':'大盘当日涨幅','v':v,'pts':round(pts,1),'dir':'越弱越险'})
    # 位置：三月样本IC≈0，仅作观察不计分
    factors.append({'k':'60日分位(观察)','v':s.get('pos60',0),'pts':0,'dir':'区分度弱'})
    factors.append({'k':'20日乖离(观察)','v':s.get('bias20',0),'pts':0,'dir':'区分度弱'})
    score=round(min(100,score),1)
    level='高危' if score>=60 else ('中等' if score>=40 else '较低')
    return score,level,factors

def attribute(s,rp):
    reasons=[]
    svx=rp.get('sealVolX',0) if rp else 0
    bvx=rp.get('breakVolX') if rp else None
    hold=s.get('holdRatio',0)
    if hold==0: reasons.append(('触板即砸','秒板瞬间未封住，抛压直接涌出'))
    elif hold<0.15: reasons.append(('承接不足','守板仅%d分钟即开板，封单被瞬间打穿'%(s.get('holdMin',0))))
    elif hold<0.35: reasons.append(('守板偏弱','守板%d分钟后开板，承接不牢'%(s.get('holdMin',0))))
    if svx<6 and svx>0: reasons.append(('封单偏弱','首触承接仅%.1fx(封稳组均值10x)，秒板缩量、封单资金不足'%svx))
    if bvx and bvx>=2.0: reasons.append(('开板放量','开板bar放量%.1fx，恐慌盘涌出'%bvx))
    if s.get('b_zt',0)==0: reasons.append(('板块无联动','最关联板块「%s」当日0家涨停，孤军作战'%s.get('board','')))
    if s.get('b_avgchg',0)<0: reasons.append(('板块拖累','板块平均涨幅%.2f%%，氛围偏弱'%s['b_avgchg']))
    if s.get('marketChg',0)<0: reasons.append(('大盘走弱','大盘当日%.2f%%，情绪不佳'%s['marketChg']))
    if s.get('pos60',0)>=80 or s.get('bias20',0)>=15: reasons.append(('高位获利盘','60日分位%.0f%%/乖离%.1f%%，获利盘涌出'%(s.get('pos60',0),s.get('bias20',0))))
    if s.get('breaks',0)>=2: reasons.append(('反复开板','开板%d次，封单被持续消耗'%s['breaks']))
    if s.get('dayVolRatio',0)>=2.5: reasons.append(('放量滞涨','全天量比%.1fx，放量出货嫌疑'%s['dayVolRatio']))
    if not reasons: reasons.append(('偶发炸板','无显著单一因子，多因素叠加'))
    return reasons

sec=[s for s in DS if s.get('isSecond')==1]
broke=[s for s in sec if not s['sealed']]; sealed=[s for s in sec if s['sealed']]
print('秒板样本',len(sec),'炸板',len(broke),'封稳',len(sealed))

results=[]
for s in sec:
    d=s['date']; code=s['code']
    rp=replay(code,d,s)
    mk=idx_info.get(d,{})
    s2=dict(s)
    sc,lv,fac=risk_score(s2,rp)
    reasons=attribute(s2,rp)
    results.append({
        'code':code,'name':s['name'],'date':d,'isBreak':0 if s['sealed'] else 1,
        'riskScore':sc,'riskLevel':lv,
        'core':{'firstTouch':s['firstTouch'],'fallFromLimit':s['fallFromLimit'],
                'chgClose':round((f(rp['close'])-s['prevClose'])/s['prevClose']*100,2) if rp else 0},
        'market':{'chg':mk.get('chg',s.get('marketChg',0)),'above20':mk.get('above20',bool(s.get('marketAbove20'))),'close':mk.get('close',0)},
        'board':{'name':s.get('board',''),'zt':s.get('b_zt',0),'up5':s.get('b_up5',0),'avgchg':s.get('b_avgchg',0),'n':s.get('b_n',0)},
        'volume':{'sealVolX':rp['sealVolX'] if rp else s.get('sealVolX',0),'breakVolX':rp['breakVolX'] if rp else None,
                  'earlyAmtRatio':s.get('earlyAmtRatio',0),'dayVolRatio':s.get('dayVolRatio',0)},
        'position':{'pos60':s.get('pos60',0),'bias20':s.get('bias20',0),'lian':s.get('lian',0),'up20':s.get('up20',0)},
        'breaks':s.get('breaks',0),
        'replay':rp,'reasons':[{'tag':t,'desc':x} for t,x in reasons],'riskFactors':fac
    })
results.sort(key=lambda x:(-x['isBreak'],-x['riskScore']))

def avg(xs): return round(sum(xs)/len(xs),2) if xs else 0
br=[s for s in results if s['isBreak']]; se=[s for s in results if not s['isBreak']]
dims=[('守板占比','holdRatio',lambda s:s['replay']['holdRatio'] if s['replay'] else 0),
 ('守板分钟','holdMin',lambda s:s['replay']['holdMin'] if s['replay'] else 0),
 ('开板次数','breaks',lambda s:s['breaks']),
 ('板块涨停家数','b_zt',lambda s:s['board']['zt']),
 ('板块平均涨幅%','b_avgchg',lambda s:s['board']['avgchg']),
 ('大盘涨幅%','marketChg',lambda s:s['market']['chg']),
 ('60日分位%','pos60',lambda s:s['position']['pos60']),
 ('20日乖离%','bias20',lambda s:s['position']['bias20']),
 ('全天量比','dayVolRatio',lambda s:s['volume']['dayVolRatio']),
 ('首触承接倍','sealVolX',lambda s:s['replay']['sealVolX'] if s['replay'] else 0)]
from collections import Counter
out={'total':len(sec),'nBreak':len(broke),'nSeal':len(sealed),'granularity':'15分钟',
     'range':f"{min(s['date'] for s in sec)}~{max(s['date'] for s in sec)}",
     'note':'三个月分析采用15分钟粒度(新浪scale=15覆盖76交易日)；5分钟仅覆盖22日、东财全线不可用、腾讯缓存仅7日',
     'compare':[{'label':l,'key':k,'break':avg([f(s) for s in br]),'seal':avg([f(s) for s in se])} for l,k,f in dims],
     'stats':{'risk_break':avg([s['riskScore'] for s in br]),'risk_seal':avg([s['riskScore'] for s in se]),
              'market_down':sum(1 for s in br if s['market']['chg']<0),
              'market_below20':sum(1 for s in br if not s['market']['above20']),
              'board_zero_zt':sum(1 for s in br if s['board']['zt']==0),
              'board_neg':sum(1 for s in br if s['board']['avgchg']<0),'n_break':len(br),'n_seal':len(se)},
     'reason_dist':dict(Counter(s['reasons'][0]['tag'] for s in br)),
     'samples':results}
json.dump(out,open(os.path.join(BASE,'secondboard_break_analysis_3m.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
print('已输出 secondboard_break_analysis_3m.json')
print('风险分 炸板',out['stats']['risk_break'],'封稳',out['stats']['risk_seal'])
print('首因',out['reason_dist'])
