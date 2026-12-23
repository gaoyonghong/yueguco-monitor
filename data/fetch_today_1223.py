# -*- coding: utf-8 -*-
"""抓取指定交易日(默认今日)全池1分钟分时、腾讯批量行情、东财涨停池，供真实引擎回放。"""
import concurrent.futures, json, os, sys, time, urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
DATE = sys.argv[1] if len(sys.argv) > 1 else time.strftime('%Y%m%d')

def get(url, ref='https://gu.qq.com/', timeout=12):
    req = urllib.request.Request(url, headers={
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) YGCMonitor/1.0',
        'Referer': ref})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()

def tx_sym(s):
    return ('sh' if s['mkt'] == '1' else 'sz') + s['code']

def fetch_quotes(pool):
    syms = ','.join(tx_sym(s) for s in pool)
    txt = get('http://qt.gtimg.cn/q=' + syms).decode('gbk', 'ignore')
    out = {}
    for line in txt.split(';'):
        if '~' not in line: continue
        p = line.split('~')
        if len(p) < 40: continue
        code = p[2]
        if not (len(code) == 6 and code.isdigit()): continue
        out[code] = {
            'code': code, 'name': p[1], 'price': float(p[3] or 0),
            'prevClose': float(p[4] or 0), 'open': float(p[5] or 0),
            'high': float(p[33] or 0), 'low': float(p[34] or 0),
            'chg': float(p[32] or 0), 'ts': p[30] or '', 'amount': float(p[37] or 0) * 10000
        }
    return out

def fetch_min1(s):
    sym = tx_sym(s)
    url = 'https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + sym + '&_=' + str(int(time.time() * 1000))
    j = json.loads(get(url, timeout=10).decode('utf-8', 'ignore'))
    node = (j.get('data') or {}).get(sym) or {}
    arr = ((node.get('data') or {}).get('data')) or []
    out = []
    for line in arr:
        p = str(line).split()
        if len(p) < 4: continue
        t = p[0]
        if len(t) == 4: t = t[:2] + ':' + t[2:]
        try:
            out.append({'time': t, 'price': float(p[1]), 'cumVol': float(p[2]), 'cumAmt': float(p[3])})
        except ValueError:
            continue
    return s['code'], out

def fetch_zt():
    url = ('https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989'
           '&dpt=wz.ztzt&Pageindex=0&pagesize=600&sort=fbt:asc&date=' + DATE)
    try:
        j = json.loads(get(url, 'https://quote.eastmoney.com/', timeout=12).decode('utf-8', 'ignore'))
        d = j.get('data') or {}
        return [{'code': p.get('c'), 'name': p.get('n'), 'fbt': p.get('fbt'),
                 'lbc': p.get('lbc'), 'zbc': p.get('zbc'), 'fund': p.get('fund'),
                 'hybk': p.get('hybk')} for p in (d.get('pool') or [])]
    except Exception as e:
        return {'error': str(e)}

def main():
    cfg = open(os.path.join(ROOT, 'app', 'config.js'), encoding='utf-8').read()
    pool = json.loads(cfg[cfg.index('const POOL = ') + len('const POOL = '):cfg.index(';\n\nconst CONFIG')])
    quotes = fetch_quotes(pool)
    data, errs = {}, {}
    t0 = time.time()
    def work(s):
        try:
            c, rows = fetch_min1(s)
            return c, rows, None
        except Exception as e:
            return s['code'], [], str(e)[:80]
    data, errs = {}, {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for c, rows, err in ex.map(work, pool):
            data[c] = rows
            if err: errs[c] = err
    zt = fetch_zt()
    out = {'date': DATE, 'source': 'tx_minute', 'fetched_at': time.strftime('%Y-%m-%d %H:%M:%S'),
           'elapsed': round(time.time() - t0, 1), 'pool': pool, 'quotes': quotes,
           'zt': zt, 'errors': errs, 'data': data}
    p = os.path.join(BASE, 'minute1_pool_%s.json' % DATE)
    json.dump(out, open(p, 'w', encoding='utf-8'), ensure_ascii=False)
    ok = sum(1 for v in data.values() if len(v) >= 30)
    print('DATE=%s 分时成功=%d/%d 行情=%d 涨停池=%s 耗时=%.1fs 错误=%d' % (
        DATE, ok, len(pool), len(quotes), (len(zt) if isinstance(zt, list) else zt), out['elapsed'], len(errs)))
    if errs: print('失败样例:', list(errs.items())[:5])
    print('输出:', p)

if __name__ == '__main__':
    main()
