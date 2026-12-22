# -*- coding: utf-8 -*-
"""12-22 盘中实时预警 1 分钟复盘：定位两只首板与急拉消息缺失原因"""
import json, os, time, urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
DATE = '20261222'
CODES = {'002366': '0', '603719': '1', '603712': '1'}
NAMES = {'002366': '融发核电', '603719': '良品铺子', '603712': '七一二'}
UT = 'fa5fd1943c7b386f172d6893dbfba10b'
THRESH = {'rise1': 1.0, 'rise2': 1.8, 'rise3': 1.5, 'volBoost': 1.2, 'nearLimit': 1.0, 'candidateChg': 0.8}


def get(url, referer='https://gu.qq.com/'):
    req = urllib.request.Request(url, headers={
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': referer})
    with urllib.request.urlopen(req, timeout=12) as r:
        return r.read().decode('utf-8', 'ignore')


def fetch_tx(code, mkt):
    sym = ('sh' if mkt == '1' else 'sz') + code
    url = 'https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + sym + '&_=' + str(int(time.time() * 1000))
    j = json.loads(get(url))
    node = (j.get('data') or {}).get(sym) or {}
    arr = ((node.get('data') or {}).get('data')) or []
    out = []
    for line in arr:
        p = str(line).split()
        if len(p) < 4: continue
        out.append({'time': p[0][:2] + ':' + p[0][2:], 'price': float(p[1]),
                    'cumVol': float(p[2]), 'cumAmt': float(p[3])})
    return out


def fetch_ths(code, mkt):
    url = 'https://d.10jqka.com.cn/v4/time/hs_' + code + '/last.js?_=' + str(int(time.time() * 1000))
    text = get(url, 'https://stockpage.10jqka.com.cn/')
    a, b = text.find('('), text.rfind(')')
    obj = json.loads(text[a + 1:b])
    node = obj.get('hs_' + code) or list(obj.values())[0]
    out = []
    for line in str(node.get('data') or '').split(';'):
        p = line.split(',')
        if len(p) < 5: continue
        t = p[0]
        out.append({'time': t[:2] + ':' + t[2:], 'price': float(p[1]),
                    'cumVol': float(p[4]), 'cumAmt': float(p[2])})
    return out


def fetch_east(code, mkt):
    url = ('https://push2.eastmoney.com/api/qt/stock/trends2/get'
           '?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13'
           '&fields2=f51,f52,f53,f54,f55,f56,f57,f58'
           '&ut=' + UT + '&ndays=1&iscr=0&iscca=0&secid=' + mkt + '.' + code
           + '&_=' + str(int(time.time() * 1000)))
    j = json.loads(get(url, 'https://quote.eastmoney.com/'))
    tr = ((j.get('data') or {}).get('trends')) or []
    out = []
    cv = 0.0
    for line in tr:
        p = str(line).split(',')
        t = p[0][11:16]
        if t < '09:30' or t > '15:00': continue
        vol = float(p[5])
        cv += vol
        out.append({'time': t, 'price': float(p[1]), 'cumVol': cv, 'cumAmt': float(p[6])})
    return out


def calc_rise(points, i):
    if i < 5: return None
    seg = points[i - 5:i + 1]
    p = [x['price'] for x in seg]
    v = [x.get('cumVol', 0) for x in seg]
    last = p[-1]
    def pct(base): return (last - base) / base * 100 if base > 0 else 0
    vol_last = max(0, v[-1] - v[-2])
    vol_avg5 = max(1, (v[-1] - v[0]) / 5)
    return {'r1': round(pct(p[-2]), 2), 'r2': round(pct(p[-3]), 2),
            'r3': round(pct(p[-4]), 2), 'r5': round(pct(p[0]), 2),
            'volBoost': round(vol_last / vol_avg5, 2)}


def replay(points, prev_close, limit_price):
    hits = []; fired = set()
    for i, x in enumerate(points):
        price, t = x['price'], x['time']
        chg = (price - prev_close) / prev_close * 100
        gap = (limit_price - price) / limit_price * 100
        r = calc_rise(points, i)
        if r and r['r1'] >= THRESH['rise1'] and r['volBoost'] >= THRESH['volBoost'] and 'fast_rise' not in fired:
            fired.add('fast_rise')
            hits.append({'time': t, 'type': 'fast_rise',
                         'label': '急速拉升 r1=%.2f%% 量能%.2fx' % (r['r1'], r['volBoost']), 'chg': round(chg, 2)})
        if price >= limit_price - 0.001 and 'sealed_limit' not in fired:
            fired.add('sealed_limit')
            hits.append({'time': t, 'type': 'sealed_limit', 'label': '封板 %.2f' % price, 'chg': round(chg, 2)})
        elif 0 < gap <= THRESH['nearLimit'] and chg > 0 and 'near_limit' not in fired:
            fired.add('near_limit')
            hits.append({'time': t, 'type': 'near_limit', 'label': '临近封板 距涨停%.2f%%' % gap, 'chg': round(chg, 2)})
    return hits


def main():
    net = json.load(open(os.path.join(BASE, 'daily_network.json'), encoding='utf-8'))
    quotes = {r['code']: r for r in json.load(open(os.path.join(BASE, 'quotes_1222.json'), encoding='utf-8'))}
    raw = {'date': DATE, 'source_status': {}, 'data': {}}
    for code, mkt in CODES.items():
        raw['data'][code] = {}
        for src, fn in [('tx', fetch_tx), ('ths', fetch_ths), ('east', fetch_east)]:
            try:
                rows = fn(code, mkt)
                raw['data'][code][src] = rows
                raw['source_status'][code + '_' + src] = len(rows)
                print('%-6s %-4s 拉取 %d 根 1分钟K，首=%s 末=%s' % (
                    code, src, len(rows), rows[0]['time'] if rows else '-', rows[-1]['time'] if rows else '-'))
            except Exception as e:
                raw['data'][code][src] = []
                raw['source_status'][code + '_' + src] = 'ERR:' + type(e).__name__
                print('%-6s %-4s 失败 %s %s' % (code, src, type(e).__name__, str(e)[:80]))
    path = os.path.join(BASE, 'minute1_%s.json' % DATE)
    json.dump(raw, open(path, 'w', encoding='utf-8'), ensure_ascii=False)
    print('原始1分钟数据已保存', path)

    print('\n===== 1分钟复盘（引擎口径：min1涨速≥1.0% 且 量能≥1.2x）=====')
    out = {}
    for code in CODES:
        prev = quotes[code]['prev']
        limit = round(prev * 1.1, 2)
        pts = raw['data'][code]['tx'] or raw['data'][code]['ths'] or raw['data'][code]['east']
        hits = replay(pts, prev, limit) if pts else []
        first_chg = next((x['time'] for x in pts if (x['price'] - prev) / prev * 100 > THRESH['candidateChg']), None) if pts else None
        print('\n%s %s 昨收%.2f 涨停%.2f | 首根>0.8%%时刻 %s | 命中 %d 条' % (
            code, NAMES[code], prev, limit, first_chg, len(hits)))
        for h in hits:
            print('   %s  %-14s %s  (涨幅%.2f%%)' % (h['time'], h['type'], h['label'], h['chg']))
        # 急拉明细（所有达到r1>=1.0的时刻）
        all_rise = []
        for i, x in enumerate(pts):
            r = calc_rise(pts, i)
            if r and r['r1'] >= THRESH['rise1']:
                all_rise.append((x['time'], r['r1'], r['volBoost']))
        print('   全部 r1>=1.0 时刻(前8):', all_rise[:8])
        out[code] = {'name': NAMES[code], 'prev': prev, 'limit': limit, 'first_chg': first_chg,
                     'hits': hits, 'all_rise': all_rise}
    json.dump(out, open(os.path.join(BASE, 'replay_1222.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
