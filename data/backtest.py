# -*- coding: utf-8 -*-
"""
月股池首板打板策略回测
数据源: 通达信本地日线 vipdoc (截至 2026-12-07)
逻辑: 池内股票历史首板(连续涨停第一天) -> 以涨停收盘价买入 -> T+1 卖出
"""
import struct, json, os, statistics
from collections import defaultdict

BASE = 'D:/new_tdx/vipdoc'
OUT = 'C:/Users/Administrator/WorkBuddy/spaces/2026_12_08_21-21-44/data'
START = 20251208
END   = 20261207

def read_day(code, setcode):
    market = 'sh' if str(setcode) == '1' else ('bj' if str(setcode) == '2' else 'sz')
    path = f'{BASE}/{market}/lday/{market}{code}.day'
    if not os.path.exists(path):
        return []
    with open(path, 'rb') as f:
        data = f.read()
    recs = []
    for i in range(len(data) // 32):
        d = struct.unpack('<IIIIIIII', data[i*32:(i+1)*32])
        if d[0] < 19900000 or d[0] > 20991231:
            continue
        recs.append({
            'date': d[0], 'open': d[1]/100.0, 'high': d[2]/100.0,
            'low': d[3]/100.0, 'close': d[4]/100.0,
            'amount': d[5], 'vol': d[6]
        })
    return recs

def limit_pct(code):
    if code.startswith('688') or code.startswith('689'):
        return 0.20
    if code.startswith('30') or code.startswith('301'):
        return 0.20
    if code.startswith('8') or code.startswith('4') or code.startswith('920'):
        return 0.30
    return 0.10

def is_limit_up(cur, prev, pct):
    if not prev or prev['close'] <= 0:
        return False
    chg = (cur['close'] - prev['close']) / prev['close']
    # 收盘封在涨停价(允许千分之三误差)，且最高=收盘
    return chg >= pct - 0.005 and abs(cur['high'] - cur['close']) < 0.011

# ---------- 大盘环境 ----------
idx = read_day('000001', '1')
idx_map = {r['date']: r for r in idx}
idx_dates = sorted(idx_map.keys())
def idx_state(date):
    """返回大盘当日状态"""
    if date not in idx_map:
        return {}
    pos = idx_dates.index(date)
    if pos < 25:
        return {}
    cur = idx_map[date]
    prev = idx_map[idx_dates[pos-1]]
    ma20 = sum(idx_map[d]['close'] for d in idx_dates[pos-20:pos]) / 20
    chg = (cur['close'] - prev['close']) / prev['close']
    # 近5日/20日趋势
    ret5 = (cur['close'] - idx_map[idx_dates[pos-5]]['close']) / idx_map[idx_dates[pos-5]]['close']
    ret20 = (cur['close'] - idx_map[idx_dates[pos-20]]['close']) / idx_map[idx_dates[pos-20]]['close']
    return {
        'idx_chg': round(chg*100, 2),
        'idx_ma20': round(cur['close']/ma20 - 1, 4),
        'idx_ret5': round(ret5*100, 2),
        'idx_ret20': round(ret20*100, 2),
        'idx_above_ma20': cur['close'] > ma20,
    }

# ---------- 月股池 ----------
pool = json.load(open(f'{OUT}/yueguco_pool.json', encoding='utf-8'))
print(f'月股池成分股: {len(pool)} 只')

trades = []
stock_stat = []
for s in pool:
    code, setcode = s['code'], s['setcode']
    recs = read_day(code, setcode)
    if not recs:
        continue
    pct = limit_pct(code)
    recs = [r for r in recs if START <= r['date'] <= END]
    if len(recs) < 30:
        continue
    n_limit = 0
    for i in range(1, len(recs)-1):
        cur = recs[i]
        prev = recs[i-1]
        if not is_limit_up(cur, prev, pct):
            continue
        n_limit += 1
        # 首板: 前一交易日不是涨停
        if i >= 2:
            prev2 = recs[i-2]
            if is_limit_up(prev, prev2, pct):
                continue  # 连板, 非首板
        # 量比: 当日量 / 前5日均量
        vol5 = sum(r['vol'] for r in recs[max(0,i-5):i]) / max(1, len(recs[max(0,i-5):i]))
        vol_ratio = cur['vol']/vol5 if vol5 > 0 else 0
        # 位置: 距60日最高/最低分位
        window = recs[max(0,i-60):i+1]
        hi60 = max(r['high'] for r in window)
        lo60 = min(r['low'] for r in window)
        pos60 = (cur['close']-lo60)/(hi60-lo60) if hi60 > lo60 else 0.5
        # 距20日均线
        w20 = recs[max(0,i-20):i+1]
        ma20 = sum(r['close'] for r in w20)/len(w20)
        bias20 = cur['close']/ma20 - 1
        # 前一日涨跌幅
        prev_chg = (prev['close']-recs[i-2]['close'])/recs[i-2]['close'] if i>=2 else 0
        # 买入价 = 涨停收盘价 (打板假设)
        buy = cur['close']
        nxt = recs[i+1]
        ret_open = (nxt['open'] - buy)/buy
        ret_close = (nxt['close'] - buy)/buy
        ret_high = (nxt['high'] - buy)/buy
        ret_low = (nxt['low'] - buy)/buy
        # 持有2/3/5日
        def fwd(n):
            if i+1+n < len(recs):
                return (recs[i+n]['close']-buy)/buy
            return None
        env = idx_state(cur['date'])
        trades.append({
            'code': code, 'setcode': setcode, 'date': cur['date'],
            'buy': round(buy, 2),
            'ret_open': round(ret_open*100, 2),
            'ret_close': round(ret_close*100, 2),
            'ret_high': round(ret_high*100, 2),
            'ret_low': round(ret_low*100, 2),
            'ret_2d': round(fwd(2)*100, 2) if fwd(2) is not None else None,
            'ret_3d': round(fwd(3)*100, 2) if fwd(3) is not None else None,
            'ret_5d': round(fwd(5)*100, 2) if fwd(5) is not None else None,
            'vol_ratio': round(vol_ratio, 2),
            'pos60': round(pos60, 3),
            'bias20': round(bias20*100, 2),
            'prev_chg': round(prev_chg*100, 2),
            'amount_yi': round(cur['amount']/1e8, 2),
            'limit_pct': int(pct*100),
            **env
        })
    stock_stat.append({'code': code, 'setcode': setcode, 'n_days': len(recs), 'n_limit': n_limit})

print(f'识别首板交易: {len(trades)} 笔')

# ---------- 汇总统计 ----------
def stat(vals):
    vals = [v for v in vals if v is not None]
    if not vals:
        return {}
    wins = [v for v in vals if v > 0]
    losses = [v for v in vals if v <= 0]
    return {
        'n': len(vals),
        'win_rate': round(len(wins)/len(vals)*100, 1),
        'avg': round(statistics.mean(vals), 2),
        'median': round(statistics.median(vals), 2),
        'avg_win': round(statistics.mean(wins), 2) if wins else 0,
        'avg_loss': round(statistics.mean(losses), 2) if losses else 0,
        'pl_ratio': round(abs(statistics.mean(wins)/statistics.mean(losses)), 2) if losses and statistics.mean(losses)!=0 else None,
        'max': round(max(vals), 2),
        'min': round(min(vals), 2),
    }

summary = {
    'pool_size': len(pool),
    'n_stocks_with_data': len(stock_stat),
    'total_first_boards': len(trades),
    'period': f'{START}-{END}',
    'data_source': '通达信本地日线(未复权)',
    'ret_open': stat([t['ret_open'] for t in trades]),
    'ret_close': stat([t['ret_close'] for t in trades]),
    'ret_high': stat([t['ret_high'] for t in trades]),
    'ret_low': stat([t['ret_low'] for t in trades]),
    'ret_2d': stat([t['ret_2d'] for t in trades]),
    'ret_3d': stat([t['ret_3d'] for t in trades]),
    'ret_5d': stat([t['ret_5d'] for t in trades]),
}

# ---------- 分组分析 ----------
def group_stat(key_func, vals_key='ret_close'):
    g = defaultdict(list)
    for t in trades:
        k = key_func(t)
        if t[vals_key] is not None:
            g[k].append(t[vals_key])
    out = {}
    for k, v in g.items():
        s = stat(v)
        s['n'] = len(v)
        out[str(k)] = s
    return out

def bucket(v, edges, labels):
    for e, l in zip(edges, labels):
        if v < e:
            return l
    return labels[-1]

groups = {
    'by_month': group_stat(lambda t: str(t['date'])[:6]),
    'by_vol_ratio': group_stat(lambda t: bucket(t['vol_ratio'], [0.8,1.2,2.0,4.0], ['<0.8缩量','0.8-1.2平量','1.2-2温和放量','2-4显著放量','>4巨量'])),
    'by_pos60': group_stat(lambda t: bucket(t['pos60'], [0.3,0.6,0.85], ['低位<30%','中位30-60%','高位60-85%','极高位>85%'])),
    'by_idx_chg': group_stat(lambda t: bucket(t.get('idx_chg',0), [-2,-0.5,0.5,2], ['大跌<-2%','小跌-2~-0.5%','震荡-0.5~0.5%','小涨0.5~2%','大涨>2%'])),
    'by_idx_ma20': group_stat(lambda t: '指数20日线上' if t.get('idx_above_ma20') else '指数20日线下'),
    'by_bias20': group_stat(lambda t: bucket(t['bias20'], [0,5,10], ['20日线下/附近','乖离0-5%','乖离5-10%','乖离>10%'])),
    'by_board': group_stat(lambda t: f"{t['limit_pct']}%板"),
    'by_prev_chg': group_stat(lambda t: bucket(t['prev_chg'], [-3,0,3], ['前一日跌>3%','前一日跌0~3%','前一日涨0~3%','前一日涨>3%'])),
    'by_amount': group_stat(lambda t: bucket(t['amount_yi'], [1,3,8,20], ['成交额<1亿','1-3亿','3-8亿','8-20亿','>20亿'])),
}

result = {'summary': summary, 'groups': groups, 'trades': trades, 'stock_stat': stock_stat}
json.dump(result, open(f'{OUT}/backtest_result.json','w',encoding='utf-8'), ensure_ascii=False, indent=1)

print('\n=== 总体统计(次日收盘卖出) ===')
print(json.dumps(summary['ret_close'], ensure_ascii=False, indent=1))
print('\n=== 总体统计(次日开盘卖出) ===')
print(json.dumps(summary['ret_open'], ensure_ascii=False, indent=1))
print('\n=== 大盘20日线分组 ===')
print(json.dumps(groups['by_idx_ma20'], ensure_ascii=False, indent=1))
print('\n=== 量比分组 ===')
print(json.dumps(groups['by_vol_ratio'], ensure_ascii=False, indent=1))
print('\n=== 位置分组 ===')
print(json.dumps(groups['by_pos60'], ensure_ascii=False, indent=1))
