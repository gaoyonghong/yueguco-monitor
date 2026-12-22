# -*- coding: utf-8 -*-
"""网络日线抓取（脱离通达信本地依赖，全自动）。

数据源自动择优：腾讯(ifzq.gtimg) 为主源，新浪(sina) 为备源。
腾讯字段 [日期,开,收,高,低,成交量(手)]；新浪 {day,open,high,low,close,volume(股)}。
成交额(amount) 两源都不直接给，用 成交量×均价 估算（仅用于板块内相对排名，精度足够）。

输出 daily_network.json: {code: [{date:int,open,high,low,close,amount,vol}, ...]}
与 build_lian2_dataset.read_day 的字段完全一致，供其优先读取。

用法：
  python fetch_daily_network.py            # 增量：只补 cache 里没有最新交易日的代码
  python fetch_daily_network.py --force    # 强制重抓全部
"""
import json, os, re, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE = os.path.dirname(os.path.abspath(__file__))
POOL = json.load(open(os.path.join(BASE, 'yueguco_pool.json'), encoding='utf-8'))
CACHE = os.path.join(BASE, 'daily_network.json')
LMT = 80  # 近80交易日，覆盖近3个月回测窗口
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Referer': 'https://finance.sina.com.cn/'}
FORCE = '--force' in sys.argv

def mkt_of(code):
    return 'sh' if code.startswith('6') else ('bj' if code.startswith('8') or code.startswith('4') else 'sz')

def secid(code):
    return ('1.' if code.startswith('6') else '0.') + code

def get(url, tries=3, timeout=12):
    for i in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout).read().decode('utf-8', 'ignore')
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(0.4 * (i + 1))

def fetch_tx(code):
    """腾讯日线（主源）：返回统一格式 recs，失败返回 []"""
    sym = mkt_of(code) + code
    url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=%s,day,,,%d,qfq' % (sym, LMT)
    txt = get(url)
    node = json.loads(txt)['data'].get(sym)
    if not node:
        return []
    kl = node.get('qfqday') or node.get('day') or []
    recs = []
    for k in kl:
        try:
            day = int(str(k[0]).replace('-', ''))
            o, c, h, l = float(k[1]), float(k[2]), float(k[3]), float(k[4])
            vol_hand = float(k[5]) if len(k) > 5 else 0.0
            vol = vol_hand * 100.0                 # 手 -> 股
            avg = (h + l + c + o) / 4.0
            amount = vol * avg                     # 估算成交额(元)
            recs.append({'date': day, 'open': o, 'high': h, 'low': l,
                         'close': c, 'amount': amount, 'vol': vol})
        except (ValueError, IndexError):
            continue
    return recs

def fetch_sina(code):
    """新浪日线（备源）：volume 为股数"""
    sym = mkt_of(code) + code
    url = ('https://quotes.sina.cn/cn/api/jsonp_v2.php/x/CN_MarketDataService.getKLineData'
           '?symbol=%s&scale=240&ma=no&datalen=%d' % (sym, LMT))
    txt = get(url)
    m = re.search(r'\((.*)\)', txt, re.S)
    if not m:
        return []
    data = json.loads(m.group(1))
    recs = []
    for b in data:
        try:
            day = int(str(b['day'])[:10].replace('-', ''))
            o, h, l, c = float(b['open']), float(b['high']), float(b['low']), float(b['close'])
            vol = float(b.get('volume', 0))
            avg = (h + l + c + o) / 4.0
            recs.append({'date': day, 'open': o, 'high': h, 'low': l, 'close': c,
                         'amount': vol * avg, 'vol': vol})
        except (ValueError, KeyError):
            continue
    return recs

def fetch_one(code):
    """先腾讯后新浪；返回 (code, recs, src)"""
    try:
        r = fetch_tx(code)
        if r:
            return code, r, 'tx'
    except Exception:
        pass
    try:
        r = fetch_sina(code)
        if r:
            return code, r, 'sina'
    except Exception:
        pass
    return code, [], 'fail'

def main():
    cache = json.load(open(CACHE, encoding='utf-8')) if os.path.exists(CACHE) else {}
    # 目标代码：股池 + 指数 + 3只config补充
    codes = [s['code'] for s in POOL]
    for c in ['301172', '301236', '603893']:
        if c not in codes:
            codes.append(c)
    if '000001' not in codes:
        codes.append('000001')  # 上证指数（注意 mkt_of 会判为 sh）

    # 增量判断：cache 里已有且最后日期 >= 全池最新日期的跳过
    known_last = 0
    for recs in cache.values():
        if recs:
            known_last = max(known_last, recs[-1]['date'])
    todo = []
    for c in codes:
        if FORCE or not cache.get(c):
            todo.append(c)
        elif cache[c] and cache[c][-1]['date'] < known_last:
            todo.append(c)
    print('目标 %d 只，待抓 %d 只（已知最新 %s）' % (len(codes), len(todo), known_last or '-'))

    src_stat = {'tx': 0, 'sina': 0, 'fail': 0}
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(fetch_one, c): c for c in todo}
        for f in as_completed(futs):
            code, recs, src = f.result()
            src_stat[src] += 1
            if recs:
                cache[code] = recs

    json.dump(cache, open(CACHE, 'w', encoding='utf-8'), ensure_ascii=False)
    # 健康度报告
    all_days = set()
    for recs in cache.values():
        for r in recs:
            all_days.add(r['date'])
    days = sorted(all_days)
    print('完成：%d 只，源统计 %s' % (len(cache), src_stat))
    print('日期范围 %s ~ %s（%d 交易日）' % (days[0] if days else '-', days[-1] if days else '-', len(days)))
    idx = cache.get('000001', [])
    if idx:
        print('指数最新交易日 %s' % idx[-1]['date'])
    if src_stat['fail'] > 0:
        print('警告：%d 只抓取失败，将回落到通达信本地' % src_stat['fail'])

if __name__ == '__main__':
    main()
