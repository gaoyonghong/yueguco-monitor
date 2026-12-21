# -*- coding: utf-8 -*-
"""首板炸板风险打分模型
原则：
 A. 触板瞬间可知因子（用于买入过滤/提醒打分）——板块联动、位置、乖离、大盘、高开、资金代理
 B. 盘中过程信号（触板后持续监控，用于卖出/撤离提醒）——开板次数、守板占比下滑
模型权重来自秒板子集单因子IC与命中率，做0-100风险分；时间外样本验证稳定性。
"""
import json, os
from collections import Counter

BASE = os.path.dirname(os.path.abspath(__file__))
D = json.load(open(os.path.join(BASE, 'seal_dataset.json'), encoding='utf-8'))
SUB = [s for s in D if s['isSecond']==1]   # 秒板子集
ALL = D

def clamp(x, lo=0, hi=100): return max(lo, min(hi, x))

# ---------- A. 触板瞬间风险分 ----------
def score_touch(s):
    """返回 (总分, 明细list)。总分越高炸板风险越大。"""
    det = []
    def add(name, pts, why):
        if pts: det.append({'name':name,'pts':pts,'why':why})
    # 1) 板块联动（最强）：板块涨停家数
    bzt = s.get('b_zt',0)
    if bzt == 0: add('板块无涨停共振', 25, '板块池内涨停0家')
    elif bzt == 1: add('板块共振弱', 12, '板块仅1家涨停')
    elif bzt >= 3: add('板块强共振', -12, f'板块{bzt}家涨停')
    # 板块平均涨幅
    ba = s.get('b_avgchg',0)
    if ba < 0: add('板块整体飘绿', 10, f'板块均涨{ba}%')
    elif ba >= 3: add('板块整体强势', -8, f'板块均涨{ba}%')
    # 2) 大盘环境
    if s.get('marketAbove20')==0: add('大盘破20日线', 12, '大盘失守20日线')
    if s.get('marketChg',0) < -1: add('大盘明显下跌', 8, f'大盘{s["marketChg"]}%')
    elif s.get('marketChg',0) >= 1.5: add('大盘走强', -6, f'大盘+{s["marketChg"]}%')
    # 3) 位置（日线）
    pos = s.get('pos60',50)
    if pos >= 85: add('60日分位极高', 18, f'分位{pos}%')
    elif pos >= 70: add('60日分位偏高', 10, f'分位{pos}%')
    elif pos <= 30: add('低位安全', -8, f'分位{pos}%')
    bias = s.get('bias20',0)
    if bias >= 15: add('20日乖离过大', 15, f'乖离+{bias}%')
    elif bias >= 10: add('20日乖离偏高', 8, f'乖离+{bias}%')
    elif bias <= -5: add('乖离为负/贴近均线', -6, f'乖离{bias}%')
    # 4) 连板高度
    lian = s.get('lian',1)
    if lian >= 3: add('高位连板', 12, f'{lian}连板')
    elif lian == 2: add('二板接力', 6, '2连板')
    # 5) 高开幅度（秒板高开更易炸）
    oc = s.get('openChg',0)
    if oc >= 7: add('大幅高开', 12, f'高开+{oc}%')
    elif oc >= 5: add('较高高开', 7, f'高开+{oc}%')
    elif oc < 0: add('低开更稳', -5, f'低开{oc}%')
    # 6) 资金代理：全天量比过大（放量过猛=分歧）
    vr = s.get('dayVolRatio',1)
    if vr >= 4: add('放量过猛(分歧)', 10, f'量比{vr}')
    elif vr >= 3: add('放量偏大', 5, f'量比{vr}')
    # 7) 早盘资金集中度（高=早盘抢筹强，封稳率高）
    ear = s.get('earlyAmtRatio',0)
    if ear >= 70: add('早盘资金高度集中', -8, f'早盘占比{ear}%')
    elif ear < 40: add('早盘资金分散', 8, f'早盘占比{ear}%')
    total = clamp(50 + sum(x['pts'] for x in det))  # 基准50
    return total, det

# ---------- B. 盘中过程信号（触板后监控） ----------
def process_signal(s):
    sigs = []
    if s.get('breaks',0) >= 2: sigs.append('开板≥2次·高度警戒')
    elif s.get('breaks',0) >= 1: sigs.append('已开板·警戒')
    if s.get('holdRatio',1) < 0.5: sigs.append('守板时长不足50%·撤离')
    return sigs

# 打分
for s in ALL:
    s['risk'], s['riskDetail'] = score_touch(s)

# ---------- 分层验证（秒板子集） ----------
def layer_stats(data):
    buckets = {'低(0-39)':[], '中(40-59)':[], '高(60-79)':[], '极高(80+)':[]}
    for s in data:
        r = s['risk']
        if r < 40: buckets['低(0-39)'].append(s)
        elif r < 60: buckets['中(40-59)'].append(s)
        elif r < 80: buckets['高(60-79)'].append(s)
        else: buckets['极高(80+)'].append(s)
    out = []
    for k, v in buckets.items():
        br = sum(1 for s in v if not s['sealed'])/len(v)*100 if v else 0
        out.append({'bucket':k,'n':len(v),'break_rate':round(br,1)})
    return out

layers_all = layer_stats(ALL)
layers_sec = layer_stats(SUB)

# ---------- 时间外验证：前11交易日 vs 后11交易日 ----------
days = sorted(set(s['date'] for s in SUB))
mid = len(days)//2
train = [s for s in SUB if s['date'] in days[:mid]]
test = [s for s in SUB if s['date'] in days[mid:]]
print(f'时间切分: 训练 {len(train)} ({days[0]}~{days[mid-1]}) / 测试 {len(test)} ({days[mid]}~{days[-1]})')

def auc_like(data):
    """风险分区分炸板的能力：炸板组平均分 - 封稳组平均分（越高越好）"""
    br = [s['risk'] for s in data if not s['sealed']]
    se = [s['risk'] for s in data if s['sealed']]
    return round(sum(br)/len(br)-sum(se)/len(se),1) if br and se else 0

def sep_table(data):
    out=[]
    for s in sorted(data,key=lambda x:x['risk']):
        out.append((s['code'],s['name'],s['date'],s['risk'],'炸板' if not s['sealed'] else '封稳'))
    return out

print('\n=== 风险分层（秒板子集） ===')
for l in layers_sec: print(f"  {l['bucket']:<12} n={l['n']:>3} 炸板率{l['break_rate']}%")
print('\n=== 风险分层（全部触板） ===')
for l in layers_all: print(f"  {l['bucket']:<12} n={l['n']:>3} 炸板率{l['break_rate']}%")
print(f'\n区分度(炸板均分-封稳均分): 训练{auc_like(train)} / 测试{auc_like(test)}')

# ---------- 高风险组命中明细（用于报告案例） ----------
high_cases = [s for s in SUB if s['risk']>=70]
high_cases.sort(key=lambda x:-x['risk'])
print(f'\n秒板高风险(≥70) {len(high_cases)}例, 炸板率 {sum(1 for s in high_cases if not s["sealed"])/len(high_cases)*100:.0f}%' if high_cases else '')
for s in high_cases[:8]:
    print(f"  {s['date']} {s['code']} {s['name']:<6} 分{s['risk']:>3} {'炸板' if not s['sealed'] else '封稳'} | {'; '.join(d['name'] for d in s['riskDetail'])}")

json.dump({
    'layers_all': layers_all, 'layers_sec': layers_sec,
    'sep_train': auc_like(train), 'sep_test': auc_like(test),
    'train_n': len(train), 'test_n': len(test),
    'high_cases': [{k:s[k] for k in ('code','name','date','risk','sealed','firstTouch','openChg','pos60','bias20','b_zt','b_avgchg','marketChg','lian')} for s in high_cases]
}, open(os.path.join(BASE,'score_report.json'),'w',encoding='utf-8'), ensure_ascii=False, indent=1)

# 保存带分的完整数据集供报告用
json.dump(ALL, open(os.path.join(BASE,'seal_dataset_scored.json'),'w',encoding='utf-8'), ensure_ascii=False, indent=1)
print('\n已保存 score_report.json / seal_dataset_scored.json')
