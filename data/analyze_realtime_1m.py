# -*- coding: utf-8 -*-
"""盘中实时预警 1 分钟复盘（2026-12-21 四只首板）

目的：定位「4只首板当天无任何预警、急速拉升也未出」的根因。
方法：拉取当日 1 分钟分时（腾讯/同花顺双源），逐分钟复现 app/engine.js
      calcRise + evalStock 的 fast_rise / near_limit / sealed_limit 判定，
      并对照候选股门槛（q.chg>0.8）与东财分时 cumVol 口径错误的影响。

输出：data/minute1_1221.json（原始1分钟数据）、终端复盘表。
"""
import json, os, time, urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
DATE = '20261221'
CODES = {'002131': '0', '002878': '0', '600571': '1', '603712': '1'}
NAMES = {'002131': '利欧股份', '002878': '元隆雅图', '600571': '信雅达', '603712': '七一二'}
UT = 'fa5fd1943c7b386f172d6893dbfba10b'

THRESH = {'rise1': 1.0, 'rise3': 1.5, 'rise5': 2.5, 'volBoost': 1.2,
          'nearLimit': 1.0, 'candidateChg': 0.8}


def get(url, referer='https://gu.qq.com/'):
    req = urllib.request.Request(url, headers={
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': referer})
    with urllib.request.urlopen(req, timeout=12) as r:
        return r.read().decode('utf-8', 'ignore')


def fetch_tx(code, mkt):
    sym = ('sh' if mkt == '1' else 'sz') + code
    url = ('https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + sym
           + '&_=' + str(int(time.time() * 1000)))
    j = json.loads(get(url))
    node = (j.get('data') or {}).get(sym) or {}
    arr = ((node.get('data') or {}).get('data')) or []
    out = []
    for line in arr:
        p = str(line).split()
        if len(p) < 4:
            continue
        out.append({'time': p[0][:2] + ':' + p[0][2:], 'price': float(p[1]),
                    'cumVol': float(p[2]), 'cumAmt': float(p[3])})
    return out


def fetch_ths(code, mkt):
    url = ('https://d.10jqka.com.cn/v4/time/hs_' + code
           + '/last.js?_=' + str(int(time.time() * 1000)))
    text = get(url, 'https://stockpage.10jqka.com.cn/')
    a, b = text.find('('), text.rfind(')')
    obj = json.loads(text[a + 1:b])
    node = obj.get('hs_' + code) or list(obj.values())[0]
    out = []
    for line in str(node.get('data') or '').split(';'):
        p = line.split(',')
        if len(p) < 5:
            continue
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
    for line in tr:
        p = str(line).split(',')
        out.append({'time': p[0][11:16], 'price': float(p[1]),
                    'vol': float(p[5]), 'cumAmt': float(p[6])})
    return out


def calc_rise(points, i, cum_key='cumVol'):
    """复现 engine.js calcRise：至少6个点，r1/r3/r5 + 量能放大倍数"""
    if i < 5:
        return None
    seg = points[i - 5:i + 1]
    p = [x['price'] for x in seg]
    v = [x.get(cum_key, 0) for x in seg]
    last = p[-1]

    def pct(base):
        return (last - base) / base * 100 if base > 0 else 0
    vol_last = max(0, v[-1] - v[-2])
    vol_avg5 = max(1, (v[-1] - v[0]) / 5)
    return {'r1': round(pct(p[-2]), 2), 'r3': round(pct(p[-4]), 2),
            'r5': round(pct(p[0]), 2), 'volBoost': round(vol_last / vol_avg5, 2)}


def replay(points, prev_close, limit_price, cum_key='cumVol'):
    """返回按时间排序的命中清单"""
    hits = []
    fired = set()
    for i, x in enumerate(points):
        price, t = x['price'], x['time']
        chg = (price - prev_close) / prev_close * 100
        gap = (limit_price - price) / limit_price * 100
        r = calc_rise(points, i, cum_key)
        if r and r['r1'] >= THRESH['rise1'] and r['volBoost'] >= THRESH['volBoost'] and 'fast_rise' not in fired:
            fired.add('fast_rise')
            hits.append({'time': t, 'type': 'fast_rise',
                         'label': '急速拉升 r1=%.2f%% 量能%.2fx' % (r['r1'], r['volBoost'])})
        if price >= limit_price - 0.001 and 'sealed_limit' not in fired:
            fired.add('sealed_limit')
            hits.append({'time': t, 'type': 'sealed_limit', 'label': '封板 %.2f' % price})
        elif 0 < gap <= THRESH['nearLimit'] and chg > 0 and 'near_limit' not in fired:
            fired.add('near_limit')
            hits.append({'time': t, 'type': 'near_limit', 'label': '临近封板 距涨停%.2f%%' % gap})
    return hits


def main():
    net = json.load(open(os.path.join(BASE, 'daily_network.json'), encoding='utf-8'))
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
                print('%-6s %-4s 失败 %s %s' % (code, src, type(e).__name__, e))
    path = os.path.join(BASE, 'minute1_%s.json' % DATE)
    json.dump(raw, open(path, 'w', encoding='utf-8'), ensure_ascii=False)
    print('原始1分钟数据已保存', path)

    print('\n===== 1分钟复盘（引擎口径：min1涨速≥1.0% 且 量能≥1.2x）=====')
    for code in CODES:
        rows = [r for r in net[code] if r['date'] < int(DATE)]
        prev = rows[-1]['close']
        limit = round(prev * 1.1, 2)
        pts = raw['data'][code]['tx'] or raw['data'][code]['ths']
        if not pts:
            print(code, NAMES[code], '无1分钟数据'); continue
        hits = replay(pts, prev, limit)
        # 候选门槛：首次 chg>0.8 的时间（决定何时开始加载分时）
        cand_t = ''
        for x in pts:
            if (x['price'] - prev) / prev * 100 > THRESH['candidateChg']:
                cand_t = x['time']; break
        # 1分钟最大涨速及其量能
        best = {}
        for i, x in enumerate(pts):
            r = calc_rise(pts, i)
            if r and r['r1'] > best.get('r1', -99):
                best = r; best['time'] = x['time']
        # 东财口径模拟：把每根量当累计量传入（复现 fetchMinuteEM 的 cumVol 错误）
        east_like = []
        for i, x in enumerate(pts):
            r = calc_rise(pts, i, 'vol') if False else None
        # 用构造数据模拟：cumVol 换成当根增量
        inc = [pts[0]['cumVol']]
        for i in range(1, len(pts)):
            inc.append(pts[i]['cumVol'] - pts[i - 1]['cumVol'])
        fake = [dict(p, cumVol=inc[i]) for i, p in enumerate(pts)]
        east_hits = replay(fake, prev, limit)
        print('\n%s %s 昨收%.2f 涨停%.2f' % (code, NAMES[code], prev, limit))
        print('  首次涨幅>0.8%%(进候选): %s | 1分钟最大涨速 %+.2f%% @%s 量能%.2fx' % (
            cand_t or '无', best.get('r1', 0), best.get('time', '-'), best.get('volBoost', 0)))
        print('  腾讯/同花顺正确累计量口径 → 预警: %s' % (
            '、'.join(h['time'] + ' ' + h['label'] for h in hits) or '无'))
        print('  东财错误口径(每根量当累计量) → 预警: %s' % (
            '、'.join(h['time'] + ' ' + h['label'] for h in east_hits) or '无'))


if __name__ == '__main__':
    main()
