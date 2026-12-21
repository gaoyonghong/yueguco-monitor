# -*- coding: utf-8 -*-
"""统计秒板炸板案例的规律，得出可量化风险因子。"""
import json, os
from collections import Counter

BASE = os.path.dirname(os.path.abspath(__file__))
C = json.load(open(os.path.join(BASE, 'seal_break_enriched.json'), encoding='utf-8'))
N = len(C)
print('样本数', N)

def pct(n): return f'{n}/{N} ({n/N*100:.0f}%)'

# 1. 大盘环境
market_down = [c for c in C if c['market'].get('chg', 0) < 0]
market_weak = [c for c in C if not c['market'].get('above', True)]
print('\n[1] 大盘环境')
print('  大盘当日下跌:', pct(len(market_down)))
print('  大盘破20日线:', pct(len(market_weak)))
print('  大盘涨幅分布:', sorted(c['market'].get('chg') for c in C))

# 2. 高开幅度（用分时path首根或open字段）
# 首触时间与开盘价
print('\n[2] 秒板时点')
ft = Counter(c['firstTouch'][:2] for c in C)
print('  首触时段:', dict(ft))
print('  09:35秒板:', pct(sum(1 for c in C if c['firstTouch'] == '09:35')))

# 3. 涨停基因
g_up20 = [c['gene'].get('up20', 0) for c in C]
g_lian = [c['gene'].get('lian', 1) for c in C]
g_pos = [c['gene'].get('pos60', 50) for c in C]
g_bias = [c['gene'].get('bias20', 0) for c in C]
print('\n[3] 涨停基因')
print('  20日内涨停≥3次:', pct(sum(1 for x in g_up20 if x >= 3)))
print('  20日内涨停≥5次:', pct(sum(1 for x in g_up20 if x >= 5)))
print('  连板股(≥2板):', pct(sum(1 for x in g_lian if x >= 2)))
print('  连板≥3板:', pct(sum(1 for x in g_lian if x >= 3)))
print('  60日分位≥70%:', pct(sum(1 for x in g_pos if x >= 70)))
print('  20日乖离≥15%:', pct(sum(1 for x in g_bias if x >= 15)))
print('  乖离分布:', sorted(g_bias))

# 4. 回落幅度
falls = [c['fallFromLimit'] for c in C]
print('\n[4] 炸板回落幅度')
print('  平均回落: %.1f%%' % (sum(falls)/len(falls)))
print('  回落≥5%:', pct(sum(1 for x in falls if x >= 5)))
print('  回落≥8%:', pct(sum(1 for x in falls if x >= 8)))

# 5. 组合风险因子命中（类似v25模型）
def risk_score(c):
    g=c['gene']; m=c['market']
    s=0; fs=[]
    if c['open_chg'] >= 4 if 'open_chg' in c else False: pass
    if g.get('pos60',0) >= 70: s+=20; fs.append('高位')
    if g.get('bias20',0) >= 15: s+=25; fs.append('高乖离')
    if g.get('lian',1) >= 2: s+=15; fs.append('连板')
    if g.get('up20',0) >= 5: s+=15; fs.append('涨停基因过强')
    if not m.get('above',True): s+=15; fs.append('大盘破位')
    if m.get('chg',0) < 0: s+=10; fs.append('大盘下跌')
    return s, fs

scored=[(c,)+risk_score(c) for c in C]
print('\n[5] 组合风险因子命中率')
for f in ['高位','高乖离','连板','涨停基因过强','大盘破位','大盘下跌']:
    n=sum(1 for c,s,fs in scored if f in fs)
    print(f'  {f}: {pct(n)}')
highrisk=sum(1 for c,s,fs in scored if s>=50)
print('  综合风险分≥50:', pct(highrisk))

# 保存统计
stat={
 'n':N,
 'market_down':len(market_down),'market_break20':len(market_weak),
 'first935':sum(1 for c in C if c['firstTouch']=='09:35'),
 'up20_ge3':sum(1 for x in g_up20 if x>=3),'up20_ge5':sum(1 for x in g_up20 if x>=5),
 'lian_ge2':sum(1 for x in g_lian if x>=2),'lian_ge3':sum(1 for x in g_lian if x>=3),
 'pos60_ge70':sum(1 for x in g_pos if x>=70),'bias_ge15':sum(1 for x in g_bias if x>=15),
 'fall_avg':round(sum(falls)/len(falls),1),'fall_ge5':sum(1 for x in falls if x>=5),
 'fall_ge8':sum(1 for x in falls if x>=8),
 'risk_ge50':highrisk,
}
json.dump(stat,open(os.path.join(BASE,'seal_break_stat.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
