# -*- coding: utf-8 -*-
"""
最终整合：连板预测 + 竞价买点 + 二板炸板风险
输出 lian2_final.json 供APP界面与研究使用
"""
import json, os
from collections import defaultdict
BASE=os.path.dirname(os.path.abspath(__file__))
D=json.load(open(os.path.join(BASE,'lian2_dataset_enriched.json'),encoding='utf-8'))

DONE=[t for t in D if not t.get('pending')]   # v35：统计口径排除待验证预测行
def rate(rows):
    rows=[t for t in rows if not t.get('pending')]
    if not rows: return (0,0,0.0)
    n=len(rows); l=sum(t['is_lian'] for t in rows)
    return (n,l,l/n*100)

def lian_level(s):
    if s>=70: return '极高'
    if s>=58: return '高'
    if s>=45: return '中'
    return '低'

# ---------- 二板炸板风险分(0-100, 越高越危险) ----------
def board2_risk(t):
    s=35.0; det=[]
    def add(v,name):
        nonlocal s
        s+=v; det.append({'name':name,'v':v})
    o=t['ret_open']
    if o>=5: add(-12,'竞价大超预期(≥5%)')
    elif o>=3: add(-8,'竞价超预期(3-5%)')
    elif o>=0: add(20,'竞价仅符合预期(0-3%)炸板率64%')
    else: add(28,'竞价低开(二板炸板率100%)')
    if t['score']>=58: add(-10,'连板预测分高(≥58)')
    else: add(12,'连板预测分低(炸板率58%)')
    if t['pos60']>=85: add(14,'高位(分位≥85%炸板率61%)')
    elif t['pos60']<40: add(-4,'低位')
    if t['board_co_zt']==0: add(8,'板块孤立(炸板率44%)')
    elif t['board_co_zt']>=2: add(-6,'板块共振')
    if t['first_sec']<=34500: add(3,'秒板(二板分歧大)')
    s=max(0,min(100,round(s)))
    return s,det

def risk_level(s):
    if s>=60: return '高风险'
    if s>=45: return '中风险'
    return '低风险'

for t in D:
    t['level']=lian_level(t['score'])
    if t.get('pending'):
        # 待验证预测行：竞价未知，二板炸板风险分不可计算
        t['b2risk'],t['b2riskDetail'],t['b2riskLevel']=None,[],'待竞价'
    else:
        t['b2risk'],t['b2riskDetail']=board2_risk(t)
        t['b2riskLevel']=risk_level(t['b2risk'])

# ---------- 买点决策(整合二板风险) ----------
def buy_point(t):
    o=t['ret_open']; sc=t['score']; co=t['board_co_zt']; r2=t['b2risk']
    if o>=7:
        return '打板/排板','接近涨停开; 打回封板不接秒板, 封单不牢即走', '高'
    if o>=5:
        if sc>=58 and r2<45:
            return '打板','高开+预测分高+二板风险低; 打回封确认, 切忌追高秒板','中'
        return '半路','大高开但二板风险中等; 回踩均价线承接半路, 破位即走','中'
    if o>=3:
        if sc>=58 and r2<50:
            return '半路','超预期+预测分高; 回踩不破开盘价半路介入','中'
        return '低吸','超预期但二板风险偏高; 低吸博承接, 不追高','高'
    if o>=0:
        if sc>=65 and r2<50:
            return '低吸','符合预期但预测分高; 分歧低吸, 盯板块联动','中'
        return '观望','平开+炸板风险高(符合预期组炸板64%); 放弃','高'
    if sc>=65 and co>=2:
        return '低吸','低开但预测分高+板块共振; 恐慌低吸博反包, 严格止损','高'
    return '放弃','低开+预测分低; 走弱确认, 放弃','高'

for t in D:
    if t.get('pending'):
        t['buy_risk']='待定'   # 保留 build_lian2_score 生成的竞价分档预案
        continue
    t['buy_point'],t['buy_reason'],t['buy_risk']=buy_point(t)

# ---------- 汇总统计 ----------
print('=== 最终数据集 ===')
print('样本',len(D),'(已验证',len(DONE),'/ 待验证预测',len(D)-len(DONE),')',
      '连板',sum(t['is_lian'] for t in DONE),'连板率%.1f%%'%(sum(t['is_lian'] for t in DONE)/len(DONE)*100))
print('\n=== L1连板预测分分层 ===')
for lv in ['极高','高','中','低']:
    n,l,r=rate([t for t in D if t['level']==lv])
    print('  %-3s n=%3d 连板%2d %5.1f%%'%(lv,n,l,r))
print('\n=== 二板炸板风险分层(触及二板样本) ===')
touch=[t for t in D if t.get('d1_touch_2board')]
for lv in ['高风险','中风险','低风险']:
    g=[t for t in touch if t['b2riskLevel']==lv]
    if g:
        n=len(g); b=sum(t['d1_broken_2board'] for t in g)
        print('  %-5s n=%2d 炸板%2d %.1f%%'%(lv,n,b,b/n*100))
print('\n=== 买点分布 ===')
g=defaultdict(list)
for t in DONE: g[t['buy_point']].append(t)
for k,v in sorted(g.items(),key=lambda x:-len(x[1])):
    avg=sum(t['ret_close'] for t in v)/len(v)
    lian=sum(t['is_lian'] for t in v)
    print('  %-12s n=%3d 连板%2d(%.0f%%) 次日收盘均收益%+.2f%%'%(k,len(v),lian,lian/len(v)*100,avg))

# 按交易日聚合(供界面展示)
byday=defaultdict(list)
for t in D: byday[t['date']].append(t)
days=[]
for d in sorted(byday.keys(),reverse=True):
    rows=sorted(byday[d],key=lambda x:-x['score'])
    days.append({'date':d,'n':len(rows),'lian':sum(1 for t in rows if t['is_lian']),
                 'pending':sum(1 for t in rows if t.get('pending')),
                 'idx_chg':rows[0].get('idx_chg',0),'stocks':rows})
json.dump({'rows':D,'days':days,'meta':{
    'total':len(DONE),'lian_total':sum(t['is_lian'] for t in DONE),
    'base_rate':round(sum(t['is_lian'] for t in DONE)/len(DONE)*100,1),
    'pending_total':len(D)-len(DONE), 'last_date':days[0]['date'] if days else '',
    'b2_touch':len(touch),'b2_broken':sum(t['d1_broken_2board'] for t in touch),
    'b2_break_rate':round(sum(t['d1_broken_2board'] for t in touch)/len(touch)*100,1) if touch else 0,
    'm5_covered':sum(1 for t in D if t.get('m5_bars'))}},
    open(os.path.join(BASE,'lian2_final.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
print('\n保存 lian2_final.json, 交易日',len(days))
