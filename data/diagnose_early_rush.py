# -*- coding: utf-8 -*-
"""早盘半小时(09:30-10:00)异动急速拉升漏报量化诊断。
按当前引擎 v40 口径逐分钟回放全池 1 分钟数据，对比真实异动事件。
"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
raw = json.load(open(os.path.join(BASE, 'minute1_pool_20261222.json'), encoding='utf-8'))
# 昨收来自 daily_network.json（若缺失用当日首分钟反推，不影响核心结论）
net = json.load(open(os.path.join(BASE, 'daily_network.json'), encoding='utf-8'))
if isinstance(net, dict):
    # code -> 日线数组，取 12-22 前一根（12-21）收盘价作为昨收
    PREV = {}
    for code, bars in net.items():
        if isinstance(bars, list):
            prior = [b for b in bars if int(str(b.get('date'))[:8]) < 20261222]
            if prior: PREV[code] = float(prior[-1]['close'])
else:
    PREV = {}
POOL = {s['code']: s for s in raw['pool']}
print('昨收覆盖:', len(PREV), '/', len(POOL))

def limit_price(code, prev, name):
    rate = 0.20 if (code.startswith('30') or code.startswith('688')) else 0.10
    if 'ST' in (name or '').upper(): rate = 0.05
    return round(prev * (1 + rate), 2)

def calc_rise(points, i):
    """与 app/engine.js calcRise 完全一致；要求至少6根bar。"""
    if i < 5: return None
    seg = points[i - 5:i + 1]
    p = [x['price'] for x in seg]
    v = [x.get('cumVol', 0) for x in seg]
    last = p[-1]
    pct = lambda b: (last - b) / b * 100 if b > 0 else 0
    r1 = pct(p[-2]); r2 = pct(p[-3]); r3 = pct(p[-4]); r5 = pct(p[0])
    vol_last = max(0, v[-1] - v[-2])
    vol_avg5 = max(1, (v[-1] - v[0]) / 5)
    return {'r1': r1, 'r2': r2, 'r3': r3, 'r5': r5, 'volBoost': vol_last / vol_avg5}

def cur_engine_emit(pts, i, prev, lp, fired):
    """v40 引擎逐分钟判定（乐观假设：speed=1分钟涨速且无45s等待；板块/量比条件不阻挡OR独立预警）。"""
    x = pts[i]; price = x['price']; chg = (price - prev) / prev * 100
    r = calc_rise(pts, i)
    out = []
    if r and r['r1'] >= 1.0 and r['volBoost'] >= 1.2 and 'fast_rise' not in fired:
        fired.add('fast_rise'); out.append(('fast_rise', x['time']))
    if price >= lp - 0.001 and 'sealed_limit' not in fired:
        fired.add('sealed_limit'); out.append(('sealed_limit', x['time']))
    elif 0 < (lp - price) / lp * 100 <= 1.0 and chg > 0 and 'near_limit' not in fired:
        fired.add('near_limit'); out.append(('near_limit', x['time']))
    return out

def true_events(pts, prev, lp):
    """真实异动事件：以1分钟收盘价口径定义，早盘半小时内首次出现的急拉/封板/临近板。"""
    evs = []
    fired = set()
    for i, x in enumerate(pts):
        t = x['time']
        if t < '09:30' or t > '10:00': continue
        price = x['price']; chg = (price - prev) / prev * 100
        r = calc_rise(pts, i)
        # 真实急拉：1分钟≥1.5%且量能≥1.2x，或2分钟≥2.5%
        rush = i >= 1 and (((pts[i]['price'] - pts[i-1]['price']) / pts[i-1]['price'] * 100 >= 1.5
                            and r and r['volBoost'] >= 1.2)
                           or (i >= 2 and (pts[i]['price'] - pts[i-2]['price']) / pts[i-2]['price'] * 100 >= 2.5))
        if rush and 'rush' not in fired:
            fired.add('rush'); evs.append({'type': 'rush', 'time': t, 'chg': round(chg, 2), 'i': i})
        if price >= lp - 0.001 and 'seal' not in fired:
            fired.add('seal'); evs.append({'type': 'seal', 'time': t, 'chg': round(chg, 2), 'i': i})
        elif 0 < (lp - price) / lp * 100 <= 1.0 and chg > 0 and 'near' not in fired:
            fired.add('near'); evs.append({'type': 'near', 'time': t, 'chg': round(chg, 2), 'i': i})
    return evs

def main():
    stat = defaultdict(lambda: {'total': 0, 'hit': 0, 'miss': 0, 'delay': [], 'miss_early': 0, 'total_early': 0})
    misses = []
    hits = []
    for code, s in POOL.items():
        pts = [p for p in raw['data'].get(code, []) if '09:30' <= p['time'] <= '15:00']
        if len(pts) < 10: continue
        prev = PREV.get(code)
        if not prev or prev <= 0:
            # 用12-22收盘快照里的prev（quotes_1222.json）兜底
            continue
        lp = limit_price(code, prev, s['name'])
        fired = set()
        emitted = {}
        for i in range(min(len(pts), 31)):  # 09:30-10:00
            for typ, t in cur_engine_emit(pts, i, prev, lp, fired):
                if typ not in emitted: emitted[typ] = t
        for ev in true_events(pts, prev, lp):
            kind = ev['type']
            mapped = {'rush': 'fast_rise', 'seal': 'sealed_limit', 'near': 'near_limit'}[kind]
            st = stat[kind]
            st['total'] += 1
            is_early = ev['time'] <= '09:35'
            if is_early: st['total_early'] += 1
            t_emit = emitted.get(mapped)
            if t_emit and t_emit <= ev['time']:
                st['hit'] += 1
                # 延迟（分钟）
                def m(s): return int(s[:2]) * 60 + int(s[3:5])
                st['delay'].append(m(ev['time']) - m(t_emit))
                hits.append((code, s['name'], kind, ev['time'], t_emit))
            else:
                st['miss'] += 1
                if is_early: st['miss_early'] += 1
                misses.append((code, s['name'], kind, ev['time'], ev['chg'], t_emit,
                               round((pts[min(ev['i'], len(pts)-1)]['price'] - prev) / prev * 100, 2)))
    print('===== 12-22 早盘 09:30-10:00 全池128只 当前引擎(v40) 乐观回放 =====')
    for k in ['rush', 'seal', 'near']:
        st = stat[k]
        avg = sum(st['delay']) / len(st['delay']) if st['delay'] else 0
        print('%-5s 真实事件 %3d | 命中 %3d (%.1f%%) | 漏报 %3d | 首报提前均值 %.1f分 | 09:30-09:35 漏报 %d/%d' % (
            k, st['total'], st['hit'], (st['hit'] / st['total'] * 100 if st['total'] else 0),
            st['miss'], avg, st['miss_early'], st['total_early']))
    print('\n漏报明细（前40条，按时间）：')
    for r in sorted(misses, key=lambda x: x[3])[:40]:
        print('  %s %-8s %-5s 事件%s 涨幅%+6.2f%% | 引擎命中=%s | 实际涨幅%+6.2f%%' % (
            r[0], r[1], r[2], r[3], r[4], r[5] or '无', r[6]))
    json.dump({'stat': {k: dict(v) for k, v in stat.items()}, 'misses': misses, 'hits': hits},
              open(os.path.join(BASE, 'early_rush_diagnosis.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('\n诊断输出: data/early_rush_diagnosis.json | 总漏报', len(misses))

if __name__ == '__main__':
    main()
