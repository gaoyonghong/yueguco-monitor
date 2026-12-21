# -*- coding: utf-8 -*-
"""
前两只首板 · 连板环境分析
连板定义：次日收盘涨幅 >= 涨停幅度*0.9（即次日收盘封在涨停）
三维：高开幅度 / 大盘位置 / 板块地位(代理)
"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))

bt = json.load(open(os.path.join(BASE,'backtest_result.json'), encoding='utf-8'))['trades']
s = json.load(open(os.path.join(BASE,'daily_top2_summary.json'), encoding='utf-8'))
top2 = s['top2']
names = json.load(open(os.path.join(BASE,'stock_names.json'), encoding='utf-8'))

# backtest 建索引: (code, date8) -> trade
bt_idx = {}
for t in bt:
    bt_idx[(t['code'], str(t['date']))] = t

# 当日池内涨停联动数：backtest中同一天首板笔数（月股池内）
day_count = defaultdict(int)
for t in bt:
    day_count[str(t['date'])] += 1

# 合并数据集
rows = []
for r in top2:
    code = r['code']; date = r['date']  # date已是'20251210'
    t = bt_idx.get((code, date))
    if not t:
        continue
    limit = t['limit_pct']
    is_lian = 1 if r['ret_close'] >= limit * 0.9 else 0
    # 首封时段
    sec = r['sec']
    if sec <= 9*3600+35*60: slot = '秒板(≤09:35)'
    elif sec <= 10*3600: slot = '早盘(09:35-10:00)'
    elif sec <= 11*3600+30*60: slot = '上午(10:00-11:30)'
    else: slot = '下午(13:00+)'
    rows.append({
        'code': code, 'name': r.get('name', names.get(code,code)), 'date': date,
        'rank': r['rank'], 'time': r['time'], 'slot': slot,
        'fund': r['fund'],                      # 封单额(万)
        'ret_open': r['ret_open'],              # 高开幅度
        'ret_close': r['ret_close'],
        'is_lian': is_lian, 'limit': limit,
        'idx_chg': t['idx_chg'],
        'idx_above_ma20': t['idx_above_ma20'],
        'idx_ma20': t['idx_ma20'],              # 指数相对20日线偏离%
        'idx_ret5': t['idx_ret5'], 'idx_ret20': t['idx_ret20'],
        'pos60': t['pos60'], 'bias20': t['bias20'], 'prev_chg': t['prev_chg'],
        'vol_ratio': t['vol_ratio'], 'amount_yi': t['amount_yi'],
        'day_lian_count': day_count[date],      # 当日池内首板联动数
    })

print(f'合并样本: {len(rows)} 笔, 连板 {sum(r["is_lian"] for r in rows)} 笔 '
      f'({sum(r["is_lian"] for r in rows)/len(rows)*100:.1f}%)')

def grp_stat(keyfn, label):
    """按keyfn分组统计连板率"""
    g = defaultdict(list)
    for r in rows:
        g[keyfn(r)].append(r['is_lian'])
    out = []
    for k in sorted(g, key=lambda x: str(x)):
        v = g[k]
        out.append({'group': k, 'n': len(v), 'lian': sum(v), 'rate': round(sum(v)/len(v)*100,1)})
    return out

analysis = {}

# ===== 维度1：高开幅度 =====
def open_bucket(r):
    o = r['ret_open']
    if o < 0: return '低开(<0)'
    if o < 2: return '平开(0-2%)'
    if o < 4: return '小高开(2-4%)'
    if o < 6: return '中高开(4-6%)'
    if o < 8: return '大高开(6-8%)'
    return '一字/接近涨停(≥8%)'
analysis['高开幅度'] = grp_stat(open_bucket, '高开')

# ===== 维度2：大盘位置 =====
analysis['大盘涨跌'] = grp_stat(lambda r: (
    '大跌(<-1%)' if r['idx_chg']<-1 else
    '小跌(-1~0%)' if r['idx_chg']<0 else
    '小涨(0~1%)' if r['idx_chg']<1 else
    '中涨(1~2%)' if r['idx_chg']<2 else '大涨(≥2%)'), 'idx')
analysis['大盘20日线'] = grp_stat(lambda r: '站上20日线' if r['idx_above_ma20'] else '跌破20日线', 'ma20')
analysis['大盘20日偏离'] = grp_stat(lambda r: (
    '深度回调(<-3%)' if r['idx_ma20']<-3 else
    '轻微回调(-3~0%)' if r['idx_ma20']<0 else
    '贴近(0~2%)' if r['idx_ma20']<2 else
    '偏离较大(2~5%)' if r['idx_ma20']<5 else '远离(≥5%)'), 'ma20dev')

# ===== 维度3：板块地位（代理） =====
analysis['封单额'] = grp_stat(lambda r: (
    '<1000万' if r['fund']<1000 else
    '1000-3000万' if r['fund']<3000 else
    '3000-5000万' if r['fund']<5000 else
    '5000万-1亿' if r['fund']<10000 else '≥1亿'), 'fund')
analysis['首封时段'] = grp_stat(lambda r: r['slot'], 'slot')
analysis['当日联动数'] = grp_stat(lambda r: (
    '孤立(1只)' if r['day_lian_count']<=1 else
    '2-3只' if r['day_lian_count']<=3 else
    '4-6只' if r['day_lian_count']<=6 else '≥7只(板块共振)'), 'link')
analysis['成交额'] = grp_stat(lambda r: (
    '<5亿' if r['amount_yi']<5 else
    '5-10亿' if r['amount_yi']<10 else
    '10-20亿' if r['amount_yi']<20 else '≥20亿'), 'amt')
analysis['排名'] = grp_stat(lambda r: f'第{r["rank"]}只', 'rank')

# ===== 交叉：高开 × 大盘站线 =====
cross = defaultdict(list)
for r in rows:
    ob = open_bucket(r)
    mk = '站上' if r['idx_above_ma20'] else '破线'
    cross[(ob, mk)].append(r['is_lian'])
analysis['交叉_高开x大盘'] = [
    {'group': f'{k[0]}|{k[1]}', 'n': len(v), 'lian': sum(v), 'rate': round(sum(v)/len(v)*100,1)}
    for k,v in sorted(cross.items(), key=lambda x:(str(x[0][0]),x[0][1]))
]

# ===== 交叉：高开 × 联动数 =====
cross2 = defaultdict(list)
for r in rows:
    ob = open_bucket(r)
    lk = '孤立/2只' if r['day_lian_count']<=2 else ('3-6只' if r['day_lian_count']<=6 else '≥7只共振')
    cross2[(ob, lk)].append(r['is_lian'])
analysis['交叉_高开x联动'] = [
    {'group': f'{k[0]}|{k[1]}', 'n': len(v), 'lian': sum(v), 'rate': round(sum(v)/len(v)*100,1)}
    for k,v in sorted(cross2.items(), key=lambda x:str(x[0]))
]

# ===== 交叉：站线 × 联动数 =====
cross3 = defaultdict(list)
for r in rows:
    mk = '站上' if r['idx_above_ma20'] else '破线'
    lk = '孤立/2只' if r['day_lian_count']<=2 else ('3-6只' if r['day_lian_count']<=6 else '≥7只共振')
    cross3[(mk, lk)].append(r['is_lian'])
analysis['交叉_大盘x联动'] = [
    {'group': f'{k[0]}|{k[1]}', 'n': len(v), 'lian': sum(v), 'rate': round(sum(v)/len(v)*100,1)}
    for k,v in sorted(cross3.items(), key=lambda x:str(x[0]))
]

# ===== 最优三条件组合搜索 =====
combos = []
for ob_thr in [0, 2, 4]:
    for above in [True, False]:
        for link_thr in [2, 4, 7]:
            sub = [r for r in rows if r['ret_open']>=ob_thr and r['idx_above_ma20']==above and r['day_lian_count']>=link_thr]
            if len(sub)>=8:
                combos.append({
                    'cond': f'高开≥{ob_thr}% + 大盘{"站上" if above else "跌破"}20日线 + 联动≥{link_thr}只',
                    'n': len(sub), 'lian': sum(r['is_lian'] for r in sub),
                    'rate': round(sum(r['is_lian'] for r in sub)/len(sub)*100,1),
                    'avg_ret': round(sum(r['ret_close'] for r in sub)/len(sub),2)
                })
combos.sort(key=lambda x:(-x['rate'], -x['n']))
analysis['最优组合'] = combos[:15]

# 输出
out = {
    'total': len(rows), 'lian_total': sum(r['is_lian'] for r in rows),
    'base_rate': round(sum(r['is_lian'] for r in rows)/len(rows)*100,1),
    'analysis': analysis,
    'rows': rows
}
json.dump(out, open(os.path.join(BASE,'lian_analysis.json'),'w',encoding='utf-8'), ensure_ascii=False, indent=1)

# 打印摘要
print('\n===== 维度1 高开幅度 =====')
for x in analysis['高开幅度']: print(f"  {x['group']:<20} n={x['n']:<4} 连板{x['lian']:<3} {x['rate']:>5}%")
print('\n===== 维度2 大盘位置 =====')
for key in ['大盘涨跌','大盘20日线','大盘20日偏离']:
    print(f'  --{key}--')
    for x in analysis[key]: print(f"    {x['group']:<20} n={x['n']:<4} 连板{x['lian']:<3} {x['rate']:>5}%")
print('\n===== 维度3 板块地位(代理) =====')
for key in ['封单额','首封时段','当日联动数','成交额','排名']:
    print(f'  --{key}--')
    for x in analysis[key]: print(f"    {x['group']:<22} n={x['n']:<4} 连板{x['lian']:<3} {x['rate']:>5}%")
print('\n===== 交叉组合 =====')
for key in ['交叉_高开x大盘','交叉_高开x联动','交叉_大盘x联动']:
    print(f'  --{key}--')
    for x in analysis[key]: print(f"    {x['group']:<32} n={x['n']:<4} {x['rate']:>5}%")
print('\n===== 最优三条件组合(TOP15) =====')
for x in analysis['最优组合']:
    print(f"  {x['rate']:>5}%  n={x['n']:<4} 连板{x['lian']:<3} 均收益{x['avg_ret']:>6}%  {x['cond']}")
print('\n已保存 lian_analysis.json')
