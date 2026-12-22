# -*- coding: utf-8 -*-
"""抓取股池125只近三个月(约64交易日)15分钟K线，缓存 minute15_3month.json。
新浪 scale=15 datalen=1023 覆盖约64交易日(2026-09-15~12-21)，是三个月可用的最细粒度。
（5分钟仅覆盖22日、东财全线不可用、腾讯缓存仅7日）"""
import json, os, re, time, urllib.request, sys
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE = os.path.dirname(os.path.abspath(__file__))
POOL = json.load(open(os.path.join(BASE, 'pool_current.json'), encoding='utf-8'))
CACHE = os.path.join(BASE, 'minute15_3month.json')
UA = {'User-Agent': 'Mozilla/5.0', 'Referer': 'https://finance.sina.com.cn/'}

def sym_of(code):
    return ('sh' if code.startswith('6') else 'sz') + code

def fetch(code, retries=3):
    sym = sym_of(code)
    url = f'https://quotes.sina.cn/cn/api/jsonp_v2.php/x/CN_MarketDataService.getKLineData?symbol={sym}&scale=15&ma=no&datalen=1023'
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            txt = urllib.request.urlopen(req, timeout=25).read().decode('utf-8', 'ignore')
            m = re.search(r'\((.*)\)', txt, re.S)
            data = json.loads(m.group(1))
            if isinstance(data, list) and data:
                return data
        except Exception:
            time.sleep(0.3 * (i + 1))
    return []

def main():
    cache = {}
    if os.path.exists(CACHE):
        cache = json.load(open(CACHE, encoding='utf-8'))
    force = '--force' in sys.argv
    todo = [s for s in POOL if force or not cache.get(s['code'])]
    print(f'股池 {len(POOL)} 只，待抓 {len(todo)} 只', flush=True)
    done = 0
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(fetch, s['code']): s for s in todo}
        for f in as_completed(futs):
            s = futs[f]
            r = f.result()
            if r:
                cache[s['code']] = r
            done += 1
            if done % 25 == 0:
                print(f'  已抓 {done}/{len(todo)}', flush=True)
    json.dump(cache, open(CACHE, 'w', encoding='utf-8'), ensure_ascii=False)
    days = set()
    for v in cache.values():
        for b in v:
            days.add(b['day'][:10])
    ds = sorted(days)
    print('完成：', len(cache), '只，日期', ds[0], '~', ds[-1], '共', len(ds), '交易日')

if __name__ == '__main__':
    main()
