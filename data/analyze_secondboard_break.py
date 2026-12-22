# -*- coding: utf-8 -*-
"""
10点前秒板炸板 深度复盘（分钟线视角）
=====================================
样本：月股池125只 近一月全部「10点前触板」事件（秒板），其中炸板19 / 封稳36。
粒度：5分钟bar（历史1分钟数据源不可用：东财全线RemoteDisconnected、腾讯历史分钟501），
      5分钟是覆盖全部样本的最细可用粒度；今日12-21真实1分钟数据用于方法验证。

对每个样本逐bar复盘：
  - 首封bar（触板bar）是否封住、封板放量倍数
  - 守板bar数 / 首次开板时刻 / 开板放量倍数
  - 回封次数、炸板后最低点、收盘位置
  - 大盘环境（当日指数涨跌、20日线）
  - 最关联板块（池内成分最多且有行情）、板块联动（涨停家数/涨超5%/平均涨幅）
  - 个股位置（60日分位、20日乖离、连板数、20日涨停数）
输出：secondboard_break_analysis.json

打板风险分（0-100，越高越危险）：基于秒板子集因子IC加权
  holdRatio(守板占比)低 / b_zt(板块涨停)少 / breaks(开板次数)多 /
  b_avgchg(板块均涨)低 / marketChg(大盘)弱 / dayVolRatio(全天量比)高 /
  bias20(乖离)高 / pos60(分位)高
"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
def load(n): return json.load(open(os.path.join(BASE, n), encoding='utf-8'))

POOL = load('pool_current.json')
NAME = {s['code']: s['name'] for s in POOL}
M5 = load('minute5_onemonth.json')
DAY = load('daily_onemonth.json')
IDX = load('index_sh_daily.json')
DS = load('seal_dataset.json')
BM = load('board_members.json')

STYLE_KW = ['疑似减持','减持','久不分红','连续亏损','破增发','破发','破净','基金减仓','基金增仓',
 '专精特新','中报预增','中报首亏','中报扭亏','年报','季报','风险提示','小盘股','中盘股','大盘股','微盘股',
 '超跌','高市净率','低市净率','高市盈率','低市盈率','股东户数','私募重仓','社保重仓','QFII','重仓',
 '控制权变更','定增','增发','回购','股权激励','中证500','上证50','沪深300','中证1000','标普','富时',
 'MSCI','融资融券','深股通','沪股通','一字','连板','昨日','受限','预增','预亏','扭亏','首亏','成长','价值','绩优','ST股']
def is_style(nm): return any(k in nm for k in STYLE_KW)

# 板块映射（东财真实板块，剔除风格板块）
code2boards = defaultdict(list); board2codes = defaultdict(set)
for code, bs in BM.items():
    for b in bs:
        nm = b['name']
        if is_style(nm): continue
        code2boards[code].append(nm); board2codes[nm].add(code)

def f(x):
    try: return float(x)
    except: return 0.0

def limit_rate(code, name=''):
    if code.startswith(('300','301','688','689')): return 0.20
    if 'ST' in name: return 0.05
    return 0.10

# 日线排序 + 前收
day_sorted = {}; prev_close = {}
for code, bars in DAY.items():
    sb = sorted(bars, key=lambda x: x['day'])
    day_sorted[code] = sb
    for i in range(1, len(sb)):
        prev_close[(code, sb[i]['day'][:10])] = f(sb[i-1]['close'])

# 大盘
idx_sorted = sorted(IDX, key=lambda x: x['day'])
idx_closes = [f(b['close']) for b in idx_sorted]
idx_info = {}
for i, b in enumerate(idx_sorted):
    d = b['day'][:10]; c = f(b['close'])
    pc = idx_closes[i-1] if i>0 else c
    ma20 = sum(idx_closes[max(0,i-19):i+1])/len(idx_closes[max(0,i-19):i+1])
    idx_info[d] = {'chg': round((c-pc)/pc*100,2), 'above20': c>ma20,
                   'ma20': round(ma20,1), 'close': round(c,1)}

# 5分钟按日
m5_byday = {}
for code, bars in M5.items():
    dd = defaultdict(list)
    for b in bars: dd[b['day'][:10]].append(b)
    for d in dd: dd[d].sort(key=lambda x: x['day'])
    m5_byday[code] = dd

def hm(daystr):
    h,m = daystr[11:16].split(':'); return int(h)*60+int(m)
def tstr(daystr): return daystr[11:16]

# 当日全池涨幅（板块联动用）
chg_by_day = defaultdict(dict)
for code, dd in m5_byday.items():
    for d, bars in dd.items():
        pc = prev_close.get((code,d))
        if pc and bars:
            chg_by_day[d][code] = round((f(bars[-1]['close'])-pc)/pc*100, 2)

# 最关联板块：池内当日有行情成分最多的板块（题材联动样本量最大）
def best_board(code, d):
    bds = code2boards.get(code, [])
    if not bds: return {'board':'', 'b_zt':0,'b_up5':0,'b_avgchg':0,'b_n':0}
    def score(b): return sum(1 for c in board2codes[b] if c in chg_by_day[d])
    top = sorted(bds, key=score, reverse=True)[:1]
    best = top[0]
    codes = [c for c in board2codes[best] if c in chg_by_day[d]]
    if not codes: return {'board':best,'b_zt':0,'b_up5':0,'b_avgchg':0,'b_n':0}
    chgs = [chg_by_day[d][c] for c in codes]
    return {'board':best,
            'b_zt': sum(1 for x in chgs if x>=9.5),
            'b_up5': sum(1 for x in chgs if x>=5),
            'b_avgchg': round(sum(chgs)/len(chgs),2),
            'b_n': len(codes)}

# ---------- 逐bar复盘 ----------
def replay(code, d, s):
    bars = m5_byday[code].get(d, [])
    zt = s['limitPrice']; pc = s['prevClose']
    if not bars: return None
    # 触板bar索引
    touch_i = next((i for i,b in enumerate(bars) if f(b['high'])>=zt*0.995), 0)
    tb = bars[touch_i]
    # 首封是否封住（触板bar收盘在涨停附近）
    touch_closed_seal = f(tb['close']) >= zt*0.985
    # 触板bar量能：秒板(09:35首根)无前置bar，改用「首触bar额/全天bar均额」衡量秒板放量强度
    day_amt_avg = sum(f(b['amount']) for b in bars)/len(bars) if bars else 0
    seal_vol_x = round(f(tb['amount'])/day_amt_avg,2) if day_amt_avg else 1.0
    seal_vol_basis = '首触bar/全天均额'
    # 开板bar量能相对全天均额（判断是否放量出货）
    seal_amt = f(tb['amount'])
    # 守板：触板后维持>=zt*0.985的bar
    after = bars[touch_i:]
    hold_bars = 0
    first_break_i = None
    for j,b in enumerate(after):
        if f(b['close'])>=zt*0.985: hold_bars+=1
        elif first_break_i is None and j>0: first_break_i = touch_i+j
    # 首次开板bar的量能放大（相对触板bar）
    break_vol_x = None; break_time = None
    if first_break_i is not None:
        bb = bars[first_break_i]
        break_time = tstr(bb['day'])
        break_vol_x = round(f(bb['amount'])/day_amt_avg,2) if day_amt_avg else None
    # 回封次数：开板后重新收在涨停上方的次数
    reseals = 0; prev_above = True
    for b in after:
        above = f(b['close'])>=zt*0.985
        if above and not prev_above: reseals+=1
        prev_above = above
    # 首封后下一根bar回落幅度（承接力）
    nxt = bars[touch_i+1] if touch_i+1<len(bars) else None
    next_drop = round((f(tb['close'])-f(nxt['close']))/f(tb['close'])*100,2) if nxt else 0
    # 炸板后最低价（相对涨停回落）
    post = bars[touch_i+1:]
    post_low = min((f(b['low']) for b in post), default=f(tb['close']))
    fall_from_seal = round((zt-post_low)/zt*100,2)
    # 收盘位置
    close = f(bars[-1]['close'])
    lo_all = min(f(b['low']) for b in bars); hi_all = max(f(b['high']) for b in bars)
    close_pos = round((close-lo_all)/(hi_all-lo_all)*100,1) if hi_all>lo_all else 50
    # 关键时间线（首5根+开板前后）
    timeline = []
    for k in range(touch_i, min(len(bars), touch_i+10)):
        b = bars[k]
        timeline.append({'t':tstr(b['day']),'o':round(f(b['open']),2),'h':round(f(b['high']),2),
                         'l':round(f(b['low']),2),'c':round(f(b['close']),2),
                         'amt':round(f(b['amount'])/1e4,0),'seal':f(b['close'])>=zt*0.985})
    return {
        'firstTouch': s['firstTouch'], 'firstTouchMin': s['firstTouchMin'],
        'touchClosedSeal': touch_closed_seal, 'sealVolX': seal_vol_x,
        'holdMin': hold_bars*5, 'holdRatio': round(hold_bars/len(after),2),
        'breakTime': break_time, 'breakVolX': break_vol_x,
        'reseals': reseals, 'nextDrop': next_drop, 'fallFromSeal': fall_from_seal,
        'closePos': close_pos, 'close': close, 'fallFromLimit': s['fallFromLimit'],
        'chgClose': round((close-pc)/pc*100,2), 'timeline': timeline
    }

# 打板风险分（0-100，越高越危险）—— 基于秒板子集因子IC方向加权
RISK_W = [
    ('holdRatio', 34, 'low'),   # 守板占比越低越危险
    ('b_zt', 18, 'low'),        # 板块涨停越少越危险
    ('breaks', 14, 'high'),     # 开板次数越多越危险
    ('b_avgchg', 12, 'low'),    # 板块均涨越低越危险
    ('marketChg', 10, 'low'),   # 大盘越弱越危险
    ('bias20', 7, 'high'),      # 乖离越高越危险
    ('pos60', 5, 'high'),       # 分位越高越危险
]
def risk_score(s):
    score = 0.0; factors = []
    # holdRatio: 1->0分, 0->34分
    v = s.get('holdRatio',0); pts = (1-min(1,max(0,v)))*34
    score+=pts; factors.append({'k':'守板占比','v':v,'pts':round(pts,1),'dir':'越低越险'})
    # b_zt: >=3->0分, 0->18分
    v=s.get('b_zt',0); pts=max(0,(3-min(3,v))/3)*18
    score+=pts; factors.append({'k':'板块涨停家数','v':v,'pts':round(pts,1),'dir':'越少越险'})
    # breaks: 0->0, >=3->14
    v=s.get('breaks',0); pts=min(1,v/3)*14
    score+=pts; factors.append({'k':'开板次数','v':v,'pts':round(pts,1),'dir':'越多越险'})
    # b_avgchg: >=4->0, <=-2->12
    v=s.get('b_avgchg',0); pts=min(1,max(0,(4-v)/6))*12
    score+=pts; factors.append({'k':'板块平均涨幅','v':v,'pts':round(pts,1),'dir':'越低越险'})
    # marketChg: >=1->0, <=-1->10
    v=s.get('marketChg',0); pts=min(1,max(0,(1-v)/2))*10
    score+=pts; factors.append({'k':'大盘当日涨幅','v':v,'pts':round(pts,1),'dir':'越弱越险'})
    # bias20: <=0->0, >=15->7
    v=s.get('bias20',0); pts=min(1,max(0,v/15))*7
    score+=pts; factors.append({'k':'20日乖离','v':v,'pts':round(pts,1),'dir':'越高越险'})
    # pos60: <=30->0, >=90->5
    v=s.get('pos60',0); pts=min(1,max(0,(v-30)/60))*5
    score+=pts; factors.append({'k':'60日分位','v':v,'pts':round(pts,1),'dir':'越高越险'})
    score = round(min(100,score),1)
    level = '高危' if score>=60 else ('中等' if score>=40 else '较低')
    return score, level, factors

# 炸板原因归因（按贡献排序，贴合分钟级复盘）
def attribute(s, rp):
    reasons=[]
    svx = rp.get('sealVolX',0) if rp else 0
    bvx = rp.get('breakVolX') if rp else None
    hold = s.get('holdRatio',0)
    # 承接力：守板时长是秒板炸板第一因子
    if hold==0: reasons.append(('触板即砸','秒板瞬间未封住，触板bar即回落，抛压直接涌出'))
    elif hold<0.15: reasons.append(('承接不足','守板仅%d分钟即开板，封单被瞬间打穿'%(s.get('holdMin',0))))
    elif hold<0.35: reasons.append(('守板偏弱','守板%d分钟后开板，承接不牢'%(s.get('holdMin',0))))
    # 量能：首触巨量 vs 缩量
    if svx>=2.5: reasons.append(('巨量派发','首触bar放量%.1fx(全天均额)，巨量成交后快速开板，疑似出货'%svx))
    elif svx<1.5 and svx>0: reasons.append(('封单偏弱','首触bar量能仅%.1fx，封单资金不足'%svx))
    # 开板放量
    if bvx and bvx>=2.0: reasons.append(('开板放量','开板bar放量%.1fx，恐慌盘涌出'%bvx))
    # 板块联动
    if s.get('b_zt',0)==0: reasons.append(('板块无联动','最关联板块「%s」当日0家涨停，孤军作战'%s.get('board','')))
    if s.get('b_avgchg',0)<0: reasons.append(('板块拖累','板块平均涨幅%.2f%%，氛围偏弱'%s['b_avgchg']))
    # 大盘
    if s.get('marketChg',0)<0: reasons.append(('大盘走弱','大盘当日%.2f%%，情绪不佳'%s['marketChg']))
    # 个股位置
    if s.get('pos60',0)>=80 or s.get('bias20',0)>=15: reasons.append(('高位获利盘','60日分位%.0f%%/乖离%.1f%%，获利盘涌出'%(s.get('pos60',0),s.get('bias20',0))))
    if s.get('breaks',0)>=2: reasons.append(('反复开板','开板%d次，封单被持续消耗'%s['breaks']))
    if s.get('dayVolRatio',0)>=2.5: reasons.append(('放量滞涨','全天量比%.1fx，放量出货嫌疑'%s['dayVolRatio']))
    if not reasons: reasons.append(('偶发炸板','无显著单一因子，多因素叠加'))
    return reasons

# ---------- 主循环 ----------
sec = [s for s in DS if s.get('isSecond')==1]
broke = [s for s in sec if not s['sealed']]
sealed = [s for s in sec if s['sealed']]
print('秒板样本', len(sec), '炸板', len(broke), '封稳', len(sealed))

results=[]
for s in sec:
    d=s['date']; code=s['code']
    rp = replay(code, d, s)
    bl = best_board(code, d)
    mk = idx_info.get(d, {})
    s2 = dict(s); s2.update(bl)
    sc, lv, fac = risk_score(s2)
    reasons = attribute(s2, rp)
    results.append({
        'code':code,'name':s['name'],'date':d,'isBreak':0 if s['sealed'] else 1,
        'riskScore':sc,'riskLevel':lv,
        'core':{
            'firstTouch':s['firstTouch'],'fallFromLimit':s['fallFromLimit'],
            'chgClose':round((f(rp['close'])-s['prevClose'])/s['prevClose']*100,2) if rp else 0,
        },
        'market':{'chg':mk.get('chg',0),'above20':mk.get('above20',False),'close':mk.get('close',0)},
        'board':{'name':bl['board'],'zt':bl['b_zt'],'up5':bl['b_up5'],'avgchg':bl['b_avgchg'],'n':bl['b_n']},
        'volume':{
            'sealVolX':rp['sealVolX'] if rp else s.get('sealVolX',0),
            'breakVolX':rp['breakVolX'] if rp else None,
            'earlyAmtRatio':s.get('earlyAmtRatio',0),'dayVolRatio':s.get('dayVolRatio',0),
        },
        'position':{'pos60':s.get('pos60',0),'bias20':s.get('bias20',0),
                    'lian':s.get('lian',0),'up20':s.get('up20',0)},
        'replay':rp,
        'reasons':[{'tag':t,'desc':d} for t,d in reasons],
        'riskFactors':fac
    })

results.sort(key=lambda x:(-x['isBreak'],-x['riskScore']))
out = os.path.join(BASE,'secondboard_break_analysis.json')
json.dump({'total':len(sec),'nBreak':len(broke),'nSeal':len(sealed),
           'note':'历史1分钟数据源不可用，采用5分钟最细可用粒度；今日12-21真实1分钟用于方法验证',
           'samples':results},
          open(out,'w',encoding='utf-8'), ensure_ascii=False, indent=1)
print('已输出', out)

# 摘要
print('\n=== 炸板样本风险评分TOP ===')
for r in results:
    if r['isBreak']:
        print(r['date'],r['code'],r['name'],'风险',r['riskScore'],r['riskLevel'],
              '| 首因',r['reasons'][0]['tag'],'| 板块',r['board']['name'],'涨',r['board']['avgchg'],'涨停',r['board']['zt'])
