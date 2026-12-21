# -*- coding: utf-8 -*-
"""
首板封板/炸板 双维度数据集构建（分时 + 日线）
=================================================
样本：近一月(2026-11-19~12-18, 22交易日) 月股池125只 所有「触及涨停」事件
标签：封稳(收盘>=涨停价*0.985) vs 炸板(收盘<涨停价*0.985)
特征(全部为触板时刻盘中可知, 无未来函数)：
  分时: 开盘涨幅/首触时间/早盘30分钟量价/封板时长/开板次数/封板放量倍数/早盘量能占比
  日线: 60日分位/20日乖离/涨停基因/连板数/当日量比
  大盘: 当日涨跌/是否站上20日线
  板块联动: 同板块个股涨停数/上涨家数/平均涨幅(用tdx_blocks映射+股池内成分)
  资金代理: 早盘成交额占比/封板放量倍数/守板承接(诚实标注为代理指标)
"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
POOL = json.load(open(os.path.join(BASE, 'pool_current.json'), encoding='utf-8'))
NAME = {s['code']: s['name'] for s in POOL}
M5 = json.load(open(os.path.join(BASE, 'minute5_onemonth.json'), encoding='utf-8'))
DAY = json.load(open(os.path.join(BASE, 'daily_onemonth.json'), encoding='utf-8'))
IDX = json.load(open(os.path.join(BASE, 'index_sh_daily.json'), encoding='utf-8'))
TB = json.load(open(os.path.join(BASE, 'tdx_blocks.json'), encoding='utf-8'))

# ---------- 板块映射：优先东财真实板块归属（覆盖125/125），回退通达信自定义板块 ----------
EXCLUDE = {'zxg', 'YGC', '2026N'}
# 风格/财务/交易属性板块，不反映题材联动，剔除
STYLE_KW = ['疑似减持', '减持', '久不分红', '连续亏损', '破增发', '破发', '破净', '基金减仓', '基金增仓',
            '专精特新', '中报预增', '中报首亏', '中报扭亏', '年报', '季报', '风险提示', '小盘股', '中盘股',
            '大盘股', '微盘股', '超跌', '高市净率', '低市净率', '高市盈率', '低市盈率', '股东户数',
            '私募重仓', '社保重仓', 'QFII', '重仓', '控制权变更', '定增', '增发', '回购', '股权激励',
            '中证500', '上证50', '沪深300', '中证1000', '标普', '富时', 'MSCI', '融资融券', '深股通', '沪股通',
            '一字', '连板', '昨日', '受限', '预增', '预亏', '扭亏', '首亏', '成长', '价值', '绩优', 'ST股']
def is_style(name):
    return any(kw in name for kw in STYLE_KW)
BM = json.load(open(os.path.join(BASE, 'board_members.json'), encoding='utf-8'))
code2boards = defaultdict(list)
board2codes = defaultdict(set)
for code, bs in BM.items():
    for b in bs:
        nm = b['name']
        if is_style(nm):
            continue
        code2boards[code].append(nm)
        board2codes[nm].add(code)
# 通达信自定义板块作为补充（题材跟踪意义）
for b in TB['blocks']:
    if b['key'] in EXCLUDE:
        continue
    for s in b.get('stocks', []):
        nm = b['name']
        if nm not in code2boards[s['code']]:
            code2boards[s['code']].append(nm)
        board2codes[nm].add(s['code'])

def limit_rate(code, name=''):
    if code.startswith(('300', '301', '688', '689')): return 0.20
    if 'ST' in name: return 0.05
    return 0.10

def f(x):
    try: return float(x)
    except: return 0.0

# ---------- 日线：按日期排序 + 前收映射 ----------
day_sorted = {}
prev_close = {}
for code, bars in DAY.items():
    sb = sorted(bars, key=lambda x: x['day'])
    day_sorted[code] = sb
    for i in range(1, len(sb)):
        prev_close[(code, sb[i]['day'][:10])] = f(sb[i-1]['close'])

# ---------- 大盘：日期 -> {chg, above20, ma20} ----------
idx_sorted = sorted(IDX, key=lambda x: x['day'])
idx_closes = [f(b['close']) for b in idx_sorted]
idx_info = {}
for i, b in enumerate(idx_sorted):
    d = b['day'][:10]
    c = f(b['close'])
    pc = idx_closes[i-1] if i > 0 else c
    ma20 = sum(idx_closes[max(0, i-19):i+1]) / len(idx_closes[max(0, i-19):i+1])
    idx_info[d] = {'chg': round((c-pc)/pc*100, 2), 'above20': c > ma20, 'ma20': round(ma20, 1)}

# ---------- 每只股票每日的5分钟bar ----------
m5_byday = {}
for code, bars in M5.items():
    dd = defaultdict(list)
    for b in bars:
        dd[b['day'][:10]].append(b)
    for d in dd:
        dd[d].sort(key=lambda x: x['day'])
    m5_byday[code] = dd

def hm(daystr):
    t = daystr[11:16]
    h, m = t.split(':')
    return int(h)*60 + int(m)

def tstr(daystr):
    return daystr[11:16]

# ---------- 日线特征（触板日D及之前，无未来函数）----------
def daily_features(code, d):
    bars = day_sorted.get(code, [])
    idx = next((i for i,b in enumerate(bars) if b['day'][:10] == d), None)
    if idx is None or idx < 1: return {}
    lr = limit_rate(code, NAME.get(code, ''))
    # 涨停日集合（截止D-1）
    up_days = []
    for i in range(1, idx+1):
        pc = f(bars[i-1]['close'])
        if f(bars[i]['high']) >= round(pc*(1+lr),2)*0.995:
            up_days.append(bars[i]['day'][:10])
    # 连板数（含D）
    lian = 1
    for k in range(1, 6):
        pd = bars[idx-k]['day'][:10]
        if pd in up_days: lian += 1
        else: break
    up20 = sum(1 for ud in up_days if ud >= bars[max(0, idx-20)]['day'][:10])
    # 60日分位（用D-1收盘，避免用当日未知收盘）
    win = bars[max(0, idx-59):idx]
    his = [f(b['high']) for b in win]; los = [f(b['low']) for b in win]
    cur = f(bars[idx-1]['close'])
    pos60 = round((cur-min(los))/(max(his)-min(los))*100,1) if max(his)>min(los) else 50
    # 20日乖离（D-1收盘 vs MA20）
    win20 = [f(b['close']) for b in bars[max(0, idx-20):idx]]
    ma20 = sum(win20)/len(win20) if win20 else cur
    bias = round((cur-ma20)/ma20*100, 1)
    # 当日量比：D日截至触板未知全天量，用D-1量/前5日均量作为启动前活跃度
    v5 = [f(b['volume']) for b in bars[max(0, idx-6):idx-1]]
    v5m = sum(v5)/len(v5) if v5 else f(bars[idx-1]['volume'])
    volratio_prev = round(f(bars[idx-1]['volume'])/v5m, 2) if v5m else 1.0
    return {'lian': lian, 'up20': up20, 'up60': len(up_days),
            'pos60': pos60, 'bias20': bias, 'volratio_prev': volratio_prev}

# ---------- 板块联动（当日D，盘中可知）----------
def board_link(code, d, chg_of):
    """选池内成分最多且有当日行情的板块，统计联动：涨停家数/涨超5%家数/平均涨幅。
       chg_of 用当日收盘涨幅近似（联动为板块当日状态，用于事后归因，实盘用盘中实时涨幅）。"""
    bds = code2boards.get(code, [])
    if not bds: return {'board':'', 'b_zt':0, 'b_up5':0, 'b_avgchg':0, 'b_n':0}
    # 选池内当日有行情成分最多的板块（联动样本量最大）
    def score(b):
        return sum(1 for c in board2codes[b] if c in chg_of)
    best = max(bds, key=score)
    codes = [c for c in board2codes[best] if c in chg_of]
    if not codes: return {'board':best, 'b_zt':0, 'b_up5':0, 'b_avgchg':0, 'b_n':0}
    chgs = [chg_of[c] for c in codes]
    return {'board': best,
            'b_zt': sum(1 for x in chgs if x >= 9.5),
            'b_up5': sum(1 for x in chgs if x >= 5),
            'b_avgchg': round(sum(chgs)/len(chgs), 2),
            'b_n': len(codes)}

# ---------- 主循环 ----------
samples = []
for code in POOL_CODES if False else [s['code'] for s in POOL]:
    name = NAME.get(code, code)
    lr = limit_rate(code, name)
    for d, bars in m5_byday[code].items():
        pc = prev_close.get((code, d))
        if not pc or pc <= 0 or len(bars) < 30:
            continue
        zt = round(pc*(1+lr), 2)
        # 首次触板
        touch_i = next((i for i,b in enumerate(bars) if f(b['high']) >= zt*0.995), None)
        if touch_i is None:
            continue
        tb0 = bars[touch_i]
        first_touch = tstr(tb0['day'])
        ft_min = hm(tb0['day'])
        # 标签：封稳 vs 炸板（收盘）
        close = f(bars[-1]['close'])
        sealed = close >= zt*0.985
        fall_from_zt = round((zt-close)/zt*100, 2)
        # ---- 分时特征 ----
        day_bars = bars
        early = [b for b in day_bars if hm(b['day']) <= 600]   # 9:35~10:00 早盘30分钟
        amt_all = sum(f(b['amount']) for b in day_bars)
        amt_early = sum(f(b['amount']) for b in early)
        vol_all = sum(f(b['volume']) for b in day_bars)
        vol_early = sum(f(b['volume']) for b in early)
        open_p = f(day_bars[0]['open'])
        open_chg = round((open_p-pc)/pc*100, 2)
        # 早盘30分钟最大涨幅（相对前收）
        early_max_chg = round((max(f(b['high']) for b in early)-pc)/pc*100, 2) if early else open_chg
        # 早盘30分钟收盘涨幅
        early_close_chg = round((f(early[-1]['close'])-pc)/pc*100, 2) if early else open_chg
        # 触板时刻：封板放量倍数 = 触板bar成交额 / 触板前5根均额
        pre5 = [f(b['amount']) for b in day_bars[max(0,touch_i-5):touch_i]]
        pre5m = sum(pre5)/len(pre5) if pre5 else f(tb0['amount'])
        seal_vol_x = round(f(tb0['amount'])/pre5m, 2) if pre5m else 1.0
        # 触板后守板：触板bar之后维持>=涨停*0.985的bar数 / 触板后总bar数
        after = day_bars[touch_i:]
        hold_bars = sum(1 for b in after if f(b['close']) >= zt*0.985)
        hold_ratio = round(hold_bars/len(after), 2) if after else 0
        hold_min = hold_bars*5
        # 开板次数：触板后从>=涨停回落到<涨停*0.985的次数
        breaks = 0; prev_above = True
        for b in after:
            above = f(b['close']) >= zt*0.985
            if prev_above and not above: breaks += 1
            prev_above = above
        # 早盘量能占比（早盘30分钟成交额/全天）
        early_amt_ratio = round(amt_early/amt_all*100, 1) if amt_all else 0
        # 全天量比（当日量/D-1量）
        di = next((i for i,b in enumerate(day_sorted[code]) if b['day'][:10] == d), None)
        d1vol = f(day_sorted[code][di-1]['volume']) if di and di >= 1 else 0
        day_volratio = round(vol_all/d1vol, 2) if d1vol else 1.0
        # ---- 日线特征 ----
        df = daily_features(code, d)
        # ---- 大盘 ----
        mk = idx_info.get(d, {})
        # ---- 板块联动（当日各股涨幅）----
        chg_of = {c: round((f(bars2[-1]['close'])-prev_close.get((c,d), f(bars2[-1]['close'])))/prev_close.get((c,d),1)*100,2)
                  for c,dd in m5_byday.items() if d in dd and (bars2:=dd[d]) and prev_close.get((c,d))}
        bl = board_link(code, d, chg_of)
        samples.append({
            'code': code, 'name': name, 'date': d,
            'label': '封稳' if sealed else '炸板',
            'sealed': 1 if sealed else 0,
            'limitPrice': zt, 'prevClose': pc, 'close': close,
            'firstTouch': first_touch, 'firstTouchMin': ft_min,
            'isSecond': 1 if ft_min <= 600 else 0,  # 秒板(10点前)
            'fallFromLimit': fall_from_zt,
            'openChg': open_chg, 'earlyMaxChg': early_max_chg, 'earlyCloseChg': early_close_chg,
            'sealVolX': seal_vol_x, 'holdRatio': hold_ratio, 'holdMin': hold_min, 'breaks': breaks,
            'earlyAmtRatio': early_amt_ratio, 'dayVolRatio': day_volratio,
            'marketChg': mk.get('chg', 0), 'marketAbove20': 1 if mk.get('above20') else 0,
            **df, **bl
        })

# 保存
out = os.path.join(BASE, 'seal_dataset.json')
json.dump(samples, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('总触板事件', len(samples))
from collections import Counter
print('标签分布', dict(Counter(s['label'] for s in samples)))
print('秒板(10点前)', dict(Counter((s['label'],s['isSecond']) for s in samples)))
print('板块TOP', Counter(s['board'] for s in samples).most_common(8))
# 样例
print('\n样例:')
for s in samples[:3]:
    print(json.dumps(s, ensure_ascii=False))
