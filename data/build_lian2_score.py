# -*- coding: utf-8 -*-
"""
首板进二板 连板成功率打分模型 + 买点决策
两层：
  L1 首板日收盘「连板预测分」(0-100, 越高越易连板) — 只用当日收盘可知因子
  L2 次日竞价「接力买点」— 竞价超预期程度决定 打板/半路/低吸/放弃
"""
import json, os
from collections import defaultdict
BASE=os.path.dirname(os.path.abspath(__file__))
D=json.load(open(os.path.join(BASE,'lian2_dataset.json'),encoding='utf-8'))

# ---------- L1 连板预测分 ----------
def score_l1(t):
    s=50.0; det=[]
    def add(v,name):
        nonlocal s
        s+=v; det.append({'name':name,'v':v})
    # 首封时段(越强越早)
    fs=t['first_sec']
    if fs==99999: add(0,'首封时段未知')
    elif fs<=33900: add(12,'秒板(9:25-9:35)')   # 9:25-9:35 集合竞价后瞬间
    elif fs<=34500: add(10,'早秒板(9:35前)')
    elif fs<=35400: add(6,'早盘(9:35-9:50)')
    elif fs<=39000: add(2,'上午(9:50-10:30)')
    else: add(-6,'封板偏晚(10:30后)')
    # 封单额
    f=t['seal_fund']
    if f<=0: add(0,'封单未知')
    elif f<1000: add(-10,'封单<1000万(弱)')
    elif f<5000: add(4,'封单1000-5000万')
    elif f<10000: add(2,'封单5000万-1亿')
    else: add(-2,'封单≥1亿(分歧/大盘股)')
    # 板块联动(首板同板块数)
    co=t['board_co_zt']
    if co==0: add(-8,'板块孤立(无联动)')
    elif co==1: add(6,'板块1只联动')
    elif co<=3: add(3,'板块2-3只联动')
    else: add(8,'板块共振(≥4只)')
    # 板块地位(首封排名)
    if t['board_rank_time']==1: add(4,'板块龙头(首封第1)')
    elif t['board_rank_time']<=3: add(3,'板块前排')
    else: add(-4,'板块后排')
    # 个股位置(60日分位) — 中位最佳, 高位扣分
    p=t['pos60']
    if p>=85: add(-10,'高位(分位≥85%)')
    elif p>=70: add(2,'中高位(70-85%)')
    elif p>=40: add(8,'中位(40-70%)最佳')
    else: add(3,'低位(<40%)')
    # 乖离
    b=t['bias20']
    if b>=15: add(-8,'乖离≥15%(过热)')
    elif b>=8: add(-4,'乖离8-15%(偏高)')
    elif b>=0: add(3,'乖离温和(0-8%)')
    else: add(1,'负乖离')
    # 量比
    vr=t['vol_ratio']
    if vr>=4: add(8,'量比≥4(资金活跃)')
    elif vr>=2: add(0,'量比2-4')
    elif vr>=1: add(3,'量比1-2')
    else: add(-3,'量比<1(缩量)')
    # 大盘
    ic=t['idx_chg']
    if ic>=2: add(6,'大盘大涨(≥2%)')
    elif ic>=0: add(2,'大盘红盘')
    elif ic>=-1: add(-2,'大盘小跌')
    else: add(-6,'大盘大跌(<-1%)')
    if t['idx_above_ma20']==0: add(-3,'大盘破20日线')
    s=max(0,min(100,round(s)))
    return s,det

def level(s):
    if s>=70: return '极高'
    if s>=58: return '高'
    if s>=45: return '中'
    return '低'

for t in D:
    t['score'],t['scoreDetail']=score_l1(t)
    t['level']=level(t['score'])

# ---------- L2 竞价接力买点 ----------
def buy_point(t):
    """结合L1预测分 + 次日竞价超预期程度 + 板块联动, 给出买点"""
    o=t['ret_open']; lian=t['is_lian']; co=t['board_co_zt']; sc=t['score']
    # v35：无次日竞价的待验证预测行，输出分档操作预案
    if t.get('pending'):
        t['auction']='待竞价'
        plan = '预测分%d(%s)，板块联动%d只。次日竞价≥5%%→打板；3~5%%→半路；0~3%%→%s；低开→%s' % (
            sc, t['level'], co,
            '低吸(预测分高可分歧低吸)' if sc>=65 else '观望(该档二板炸板64%)',
            '放弃(低开组二板炸板100%)' if sc<65 else '仅恐慌低吸博反包,严格止损')
        t['auction_plan']=plan
        return '待竞价', plan
    # 竞价分档
    if o>=7: auction='一字/接近涨停'
    elif o>=5: auction='大超预期'
    elif o>=3: auction='超预期'
    elif o>=0: auction='符合预期'
    else: auction='不及预期'
    t['auction']=auction
    # 买点决策树
    if o>=9.5:
        return '无法买入(一字板)','竞价一字封死, 只能等开板或次日; 追高风险极大'
    if o>=7:
        return '打板/排板','接近涨停开, 强接力; 打回封板, 不接秒板; 封单不牢即走'
    if o>=5:
        if sc>=58 and co>=1:
            return '打板','高分开盘+预测分高+板块共振; 打回封确认, 切忌追高秒板'
        return '半路','大高开但预测分一般; 观察回踩均价线承接, 半路参与, 破位即走'
    if o>=3:
        if sc>=58:
            return '半路','超预期+预测分高; 等回踩不破开盘价半路介入, 冲高不追'
        return '低吸/观望','超预期但预测分一般; 低吸博承接, 不追高'
    if o>=0:
        if sc>=65:
            return '低吸','符合预期但预测分高; 分歧低吸, 盯板块联动与封单'
        return '观望','平开+预测分低; 连板概率低, 放弃'
    # 低开
    if sc>=65 and co>=2:
        return '低吸','低开但预测分高+板块共振; 恐慌低吸博反包, 严格止损'
    return '放弃','低开+预测分低; 走弱确认, 放弃'

for t in D:
    t['buy_point'],t['buy_reason']=buy_point(t)

# ---------- 分层验证 ----------
DONE=[t for t in D if not t.get('pending')]   # v35：统计口径排除待验证预测行
def rate(rows):
    rows=[r for r in rows if not r.get('pending')]
    return (len(rows),sum(r['is_lian'] for r in rows),sum(r['is_lian'] for r in rows)/len(rows)*100) if rows else (0,0,0)
print('=== L1 连板预测分 分层验证 ===')
for lv in ['极高','高','中','低']:
    sub=[t for t in DONE if t['level']==lv]
    n,l,r=rate(sub); print('  %-3s n=%3d 连板%2d %5.1f%%'%(lv,n,l,r))
print('\n=== 分数段 ===')
for lo,hi in [(0,40),(40,50),(50,58),(58,70),(70,100)]:
    sub=[t for t in DONE if lo<=t['score']<hi]
    n,l,r=rate(sub); print('  %3d-%3d n=%3d 连板%2d %5.1f%%'%(lo,hi,n,l,r))

# 时间外样本验证(前70%训练口径IAS, 后30%验证)
D_sorted=sorted(DONE,key=lambda x:x['date'])
split=int(len(D_sorted)*0.7)
tr=D_sorted[:split]; te=D_sorted[split:]
print('\n=== 时间外样本 ===')
for name,sub in [('训练',tr),('验证',te)]:
    n,l,r=rate(sub); print('  %s n=%d 连板率%.1f%%'%(name,n,r))
# 验证集分层单调
print('  验证集分层:')
for lv in ['极高','高','中','低']:
    ss=[t for t in te if t['level']==lv]
    if ss:
        n,l,r=rate(ss); print('    %-3s n=%2d %.1f%%'%(lv,n,r))

# ---------- 买点收益验证 ----------
print('\n=== 买点 x 次日收盘收益(验证买点合理性) ===')
g=defaultdict(list)
for t in DONE: g[t['buy_point']].append(t['ret_close'])
for k,v in sorted(g.items()):
    avg=sum(v)/len(v)
    print('  %-14s n=%3d 次日收盘均收益%+6.2f%%'%(k,len(v),avg))

json.dump(D, open(os.path.join(BASE,'lian2_dataset_scored.json'),'w',encoding='utf-8'), ensure_ascii=False, indent=1)
print('\n保存 lian2_dataset_scored.json')
