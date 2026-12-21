# -*- coding: utf-8 -*-
"""抓取近三月首板样本涉及股票的15分钟分时数据(新浪)，提取T+1日分时路径"""
import json, os, re, time, urllib.request
from datetime import datetime, timedelta

BASE = os.path.dirname(os.path.abspath(__file__))
L = json.load(open(os.path.join(BASE, 'lian_analysis.json'), encoding='utf-8'))['rows']
BT = json.load(open(os.path.join(BASE, 'backtest_result.json'), encoding='utf-8'))['trades']
BT_IDX = {(str(t['code']), str(t['date'])): t for t in BT}

START = '20260913'
recent = [r for r in L if r['date'] >= START]
codes = sorted(set(r['code'] for r in recent))
print(f'近三月样本 {len(recent)} 笔 / {len(codes)} 只股票')

UA = {'User-Agent': 'Mozilla/5.0', 'Referer': 'https://finance.sina.com.cn/'}

def sym_of(code):
    return ('sh' if code.startswith('6') else 'sz') + code

def fetch_15m(code, retries=3):
    sym = sym_of(code)
    url = f'https://quotes.sina.cn/cn/api/jsonp_v2.php/x/CN_MarketDataService.getKLineData?symbol={sym}&scale=15&ma=no&datalen=1000'
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            txt = urllib.request.urlopen(req, timeout=20).read().decode('utf-8', 'ignore')
            m = re.search(r'\((.*)\)', txt, re.S)
            if not m: raise ValueError('no jsonp')
            data = json.loads(m.group(1))
            if isinstance(data, list) and data:
                return data
        except Exception as e:
            if i == retries - 1:
                print(f'  [FAIL] {code}: {type(e).__name__} {str(e)[:40]}')
            time.sleep(0.5 * (i + 1))
    return []

# 1) 拉取所有股票的15分钟K线
cache_path = os.path.join(BASE, 'minute15_cache.json')
if os.path.exists(cache_path):
    CACHE = json.load(open(cache_path, encoding='utf-8'))
    print(f'读取已有缓存: {len(CACHE)} 只')
else:
    CACHE = {}
for i, code in enumerate(codes):
    if code in CACHE and CACHE[code]:
        continue
    CACHE[code] = fetch_15m(code)
    if (i + 1) % 10 == 0:
        print(f'  抓取进度 {i+1}/{len(codes)}')
    time.sleep(0.15)
json.dump(CACHE, open(cache_path, 'w', encoding='utf-8'), ensure_ascii=False)
ok = sum(1 for v in CACHE.values() if v)
print(f'缓存完成: {ok}/{len(codes)} 只有数据')

# 2) 交易日列表（从任一覆盖全程的股票K线提取日期）
all_dates = set()
for v in CACHE.values():
    for k in v:
        all_dates.add(k['day'][:10])
trade_dates = sorted(all_dates)
print(f'交易日 {len(trade_dates)} 天: {trade_dates[0]} ~ {trade_dates[-1]}')

def next_trade_day(d):
    dt = datetime.strptime(d, '%Y%m%d').strftime('%Y-%m-%d')
    for td in trade_dates:
        if td > dt: return td
    return None

# 3) 对每笔样本提取 T+1 日分时路径
out = []
for r in recent:
    code, date = r['code'], r['date']
    t = BT_IDX.get((code, date))
    if not t: continue
    buy = t['buy']  # T日涨停收盘价(买入基准)
    limit = t['limit_pct']
    # T+1日
    d1 = next_trade_day(date)
    if not d1:
        continue
    bars = [k for k in CACHE.get(code, []) if k['day'].startswith(d1)]
    if not bars:
        continue
    # 按时间排序，标准化为相对买入价的收益%
    bars = sorted(bars, key=lambda k: k['day'])
    pts = []
    for k in bars:
        o, h, l, c = (float(k[x]) for x in ('open', 'high', 'low', 'close'))
        pts.append({
            't': k['day'][11:16],
            'o': round((o - buy) / buy * 100, 2),
            'h': round((h - buy) / buy * 100, 2),
            'l': round((l - buy) / buy * 100, 2),
            'c': round((c - buy) / buy * 100, 2),
            'vol': int(float(k['volume'])),
        })
    out.append({
        'code': code, 'name': r['name'], 'date': date, 't1': d1,
        'rank': r['rank'], 'slot': r['slot'], 'bucket': ('低开' if r['ret_open']<0 else ('平开' if r['ret_open']<2 else ('2-4%' if r['ret_open']<4 else ('4-6%' if r['ret_open']<6 else '>=6%')))),
        'buy': buy, 'limit': limit,
        'ret_open': r['ret_open'], 'ret_close': r['ret_close'],
        'is_lian': r['is_lian'], 'idx_above_ma20': bool(r['idx_above_ma20']),
        'day_lian_count': r['day_lian_count'],
        'bars': pts,
    })

json.dump(out, open(os.path.join(BASE, 'minute15_samples.json'), 'w', encoding='utf-8'), ensure_ascii=False)
print(f'提取T+1分时路径: {len(out)} 笔')
if out:
    s = out[0]
    print(f'样本[{s["code"]} {s["date"]}→{s["t1"]}] {len(s["bars"])}根, buy={s["buy"]}')
    for p in s['bars'][:4]: print('  ', p)
    # 校验 ret_open/ret_close 与分时首末
    o_first = s['bars'][0]['o']; c_last = s['bars'][-1]['c']
    print(f'  校验: 日线ret_open={s["ret_open"]}% vs 分时首根open={o_first}%; 日线ret_close={s["ret_close"]}% vs 分时末根close={c_last}%')
