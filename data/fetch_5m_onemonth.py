# -*- coding: utf-8 -*-
"""抓取股池125只近一个月(约22交易日)5分钟K线，缓存到本地。
用于识别"早盘触及涨停→尾盘炸板"形态。"""
import json, os, re, time, urllib.request, sys
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE = os.path.dirname(os.path.abspath(__file__))
POOL = json.load(open(os.path.join(BASE, 'pool_current.json'), encoding='utf-8'))
CACHE = os.path.join(BASE, 'minute5_onemonth.json')
UA = {'User-Agent': 'Mozilla/5.0', 'Referer': 'https://finance.sina.com.cn/'}

def sym_of(code):
    return ('sh' if code.startswith('6') else 'sz') + code

def fetch(code, retries=3):
    sym = sym_of(code)
    url = f'https://quotes.sina.cn/cn/api/jsonp_v2.php/x/CN_MarketDataService.getKLineData?symbol={sym}&scale=5&ma=no&datalen=1023'
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            txt = urllib.request.urlopen(req, timeout=25).read().decode('utf-8', 'ignore')
            m = re.search(r'\((.*)\)', txt, re.S)
            data = json.loads(m.group(1))
            if isinstance(data, list) and data:
                return data
        except Exception:
            time.sleep(0.4 * (i + 1))
    return []

def main():
    cache = {}
    if os.path.exists(CACHE):
        cache = json.load(open(CACHE, encoding='utf-8'))
    # --force：强制重抓全部，把缓存里已有的代码也纳入，用于每日补最新交易日的5分钟数据
    force = '--force' in sys.argv
    todo = [s for s in POOL if force or not cache.get(s['code'])]
    print(f'股池 {len(POOL)} 只，待抓 {len(todo)} 只')
    done = 0
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(fetch, s['code']): s for s in todo}
        for f in as_completed(futs):
            s = futs[f]
            cache[s['code']] = f.result()
            done += 1
            if done % 20 == 0:
                print(f'  已抓 {done}/{len(todo)}')
    json.dump(cache, open(CACHE, 'w', encoding='utf-8'), ensure_ascii=False)
    days = set()
    for v in cache.values():
        for b in v:
            days.add(b['day'][:10])
    print('完成：', len(cache), '只，日期', min(days), '~', max(days), '共', len(days), '交易日')

if __name__ == '__main__':
    main()
