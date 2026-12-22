# -*- coding: utf-8 -*-
"""拉取全池 1 分钟分时（腾讯主源 + 同花顺/东财备源），用于早盘半小时异动回放与召回率评估。"""
import concurrent.futures, json, os, time, urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
DATE = '20261222'
UT = 'fa5fd1943c7b386f172d6893dbfba10b'

def get(url, ref='https://gu.qq.com/', timeout=10):
    req = urllib.request.Request(url, headers={
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) YGCMonitor/1.0',
        'Referer': ref})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode('utf-8', 'ignore')

def fetch_tx(code, mkt):
    sym = ('sh' if mkt == '1' else 'sz') + code
    url = 'https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + sym + '&date=' + DATE
    j = json.loads(get(url))
    node = (j.get('data') or {}).get(sym) or {}
    arr = ((node.get('data') or {}).get('data')) or []
    out = []
    for line in arr:
        p = str(line).split()
        if len(p) < 4: continue
        t = p[0]
        if not (t.startswith('09:30') or t.startswith('09:3') or t.startswith('10') or t.startswith('11') or t.startswith('13') or t.startswith('14') or t.startswith('15')):
            continue
        if len(t) == 4: t = t[:2] + ':' + t[2:]
        out.append({'time': t, 'price': float(p[1]), 'cumVol': float(p[2]), 'cumAmt': float(p[3])})
    return out

def main():
    cfg = open(os.path.join(ROOT, 'app', 'config.js'), encoding='utf-8').read()
    pool = json.loads(cfg[cfg.index('const POOL = ') + len('const POOL = '):cfg.index(';\n\nconst CONFIG')])
    print('池内股票数:', len(pool))
    def work(s):
        try:
            rows = fetch_tx(s['code'], s['mkt'])
            return s, rows, None
        except Exception as e:
            return s, [], str(e)[:60]
    data, errs = {}, {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        for s, rows, err in ex.map(work, pool):
            data[s['code']] = rows
            if err: errs[s['code']] = err
    out = {'date': DATE, 'source': 'tx_minute', 'fetched_at': time.strftime('%Y-%m-%d %H:%M:%S'),
           'pool': pool, 'errors': errs, 'data': data}
    p = os.path.join(BASE, 'minute1_pool_%s.json' % DATE)
    json.dump(out, open(p, 'w', encoding='utf-8'), ensure_ascii=False)
    ok = sum(1 for v in data.values() if len(v) >= 30)
    print('成功 %d/%d, 失败 %d, 输出 %s' % (ok, len(pool), len(errs), p))
    if errs: print('失败样例:', list(errs.items())[:5])

if __name__ == '__main__':
    main()
