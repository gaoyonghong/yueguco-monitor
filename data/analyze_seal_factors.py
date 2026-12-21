# -*- coding: utf-8 -*-
"""封稳 vs 炸板 差异因子分析（分时+日线+大盘+板块联动+资金代理）
用分组均值/命中率 + 点二列相关（近似IC）衡量每个因子的区分度。
输出 factor_report.json 供 HTML 报告使用。"""
import json, os, math
from collections import Counter

BASE = os.path.dirname(os.path.abspath(__file__))
D = json.load(open(os.path.join(BASE, 'seal_dataset.json'), encoding='utf-8'))
N = len(D); NS = sum(s['sealed'] for s in D); NB = N - NS
print(f'样本 {N}: 封稳 {NS} / 炸板 {NB}')

# 秒板子集（10点前触板）——用户核心关注
SUB = [s for s in D if s['isSecond'] == 1]
NS2 = sum(s['sealed'] for s in SUB); NB2 = len(SUB)-NS2
print(f'秒板子集 {len(SUB)}: 封稳 {NS2} / 炸板 {NB2}')

# 因子定义: (key, 显示名, 高值方向对封稳有利? 说明)
FACTORS = [
    ('openChg',      '开盘涨幅%',        None, '分时'),
    ('earlyMaxChg',  '早盘30m最高涨幅%', None, '分时'),
    ('earlyCloseChg','早盘30m收盘涨幅%', None, '分时'),
    ('sealVolX',     '封板放量倍数',     None, '分时/资金'),
    ('holdRatio',    '守板时长占比',     'high', '分时'),
    ('holdMin',      '守板分钟数',       'high', '分时'),
    ('breaks',       '开板次数',         'low', '分时'),
    ('earlyAmtRatio','早盘成交占比%',    None, '分时/资金'),
    ('dayVolRatio',  '全天量比',         None, '分时/资金'),
    ('firstTouchMin','首触时间(分)',     'low', '分时'),
    ('pos60',        '60日分位%',        'low', '日线'),
    ('bias20',       '20日乖离%',        'low', '日线'),
    ('lian',         '连板数',           None, '日线'),
    ('up20',         '20日涨停次数',     None, '日线'),
    ('volratio_prev','启动前量比',       None, '日线'),
    ('marketChg',    '大盘当日涨幅%',    'high', '大盘'),
    ('marketAbove20','大盘站上20日线',   'high', '大盘'),
    ('b_zt',         '板块涨停家数',     'high', '板块联动'),
    ('b_up5',        '板块涨超5%家数',   'high', '板块联动'),
    ('b_avgchg',     '板块平均涨幅%',    'high', '板块联动'),
    ('b_n',          '板块池内成分数',   None, '板块联动'),
]

def mean(xs): return sum(xs)/len(xs) if xs else 0
def point_biserial(vals, labels):
    """点二列相关：连续值 vs 二分类(1=封稳)。返回相关系数。"""
    m1 = mean([v for v,l in zip(vals,labels) if l==1])
    m0 = mean([v for v,l in zip(vals,labels) if l==0])
    n1 = sum(1 for l in labels if l==1); n0 = len(labels)-n1
    if n1<2 or n0<2: return 0
    allv = vals
    sd = math.sqrt(sum((v-mean(allv))**2 for v in allv)/len(allv)) if len(allv)>1 else 0
    if sd == 0: return 0
    return (m1-m0)/sd*math.sqrt(n1*n0/(len(allv)**2))

def analyze_set(data, tag):
    labels = [s['sealed'] for s in data]
    out = []
    for key, disp, direction, cat in FACTORS:
        vals = [s.get(key, 0) for s in data]
        if any(not isinstance(v,(int,float)) for v in vals): continue
        sv = [v for v,l in zip(vals,labels) if l==1]
        bv = [v for v,l in zip(vals,labels) if l==0]
        r = point_biserial(vals, labels)  # 正=高值更封稳
        out.append({
            'key': key, 'disp': disp, 'cat': cat, 'direction': direction,
            'seal_mean': round(mean(sv),2), 'break_mean': round(mean(bv),2),
            'diff': round(mean(sv)-mean(bv),2),
            'ic': round(r,3), 'abs_ic': round(abs(r),3)
        })
    out.sort(key=lambda x: -x['abs_ic'])
    print(f'\n=== {tag} 因子区分度(按|IC|排序) ===')
    print(f"{'因子':<18}{'封稳均':>9}{'炸板均':>9}{'差':>8}{'IC':>8}  类别")
    for o in out:
        print(f"{o['disp']:<18}{o['seal_mean']:>9}{o['break_mean']:>9}{o['diff']:>8}{o['ic']:>8}  {o['cat']}")
    return out

all_factors = analyze_set(D, '全部触板')
sec_factors = analyze_set(SUB, '秒板子集')

# ---------- 阈值命中率分析（对秒板子集，找规避炸板的关键阈值）----------
def hit_rate(data, cond):
    hit = [s for s in data if cond(s)]
    if not hit: return {'n':0,'break_rate':0,'seal_rate':0}
    br = sum(1 for s in hit if not s['sealed'])/len(hit)*100
    return {'n':len(hit), 'break_rate':round(br,1), 'seal_rate':round(100-br,1)}

base_break = NB2/len(SUB)*100
RULES = [
    ('首封≤09:40', lambda s: s['firstTouchMin'] <= 580),
    ('首封≤09:35', lambda s: s['firstTouchMin'] <= 575),
    ('开盘涨幅≥7%', lambda s: s['openChg'] >= 7),
    ('开盘涨幅≥5%', lambda s: s['openChg'] >= 5),
    ('60日分位≥70%', lambda s: s['pos60'] >= 70),
    ('60日分位≥85%', lambda s: s['pos60'] >= 85),
    ('20日乖离≥15%', lambda s: s['bias20'] >= 15),
    ('20日乖离≥10%', lambda s: s['bias20'] >= 10),
    ('开板≥2次', lambda s: s['breaks'] >= 2),
    ('开板≥1次', lambda s: s['breaks'] >= 1),
    ('守板占比<50%', lambda s: s['holdRatio'] < 0.5),
    ('封板放量<2倍', lambda s: s['sealVolX'] < 2),
    ('封板放量≥4倍', lambda s: s['sealVolX'] >= 4),
    ('大盘破20线', lambda s: s['marketAbove20'] == 0),
    ('大盘下跌', lambda s: s['marketChg'] < 0),
    ('板块涨停≥3家', lambda s: s['b_zt'] >= 3),
    ('板块涨停=0家', lambda s: s['b_zt'] == 0),
    ('板块平均涨幅<0', lambda s: s['b_avgchg'] < 0),
    ('连板≥2', lambda s: s['lian'] >= 2),
    ('20日涨停≥3次', lambda s: s['up20'] >= 3),
]
print(f'\n=== 秒板子集 基线炸板率 {base_break:.1f}% — 单条件命中组炸板率 ===')
rules_out = []
for name, cond in RULES:
    hr = hit_rate(SUB, cond)
    rules_out.append({'name':name, **hr})
    print(f"  {name:<16} n={hr['n']:>3}  炸板率{hr['break_rate']:>5}%  (相对基线{hr['break_rate']-base_break:+.1f}pt)")

json.dump({
    'n': N, 'n_seal': NS, 'n_break': NB,
    'sub_n': len(SUB), 'sub_seal': NS2, 'sub_break': NB2,
    'base_break_rate': round(base_break,1),
    'all_factors': all_factors, 'sec_factors': sec_factors,
    'rules': rules_out
}, open(os.path.join(BASE, 'factor_report.json'),'w',encoding='utf-8'), ensure_ascii=False, indent=1)
print('\n已保存 factor_report.json')
