# -*- coding: utf-8 -*-
"""用 12-21 / 12-22 全量 1 分钟真实数据，逐分钟回放当前引擎与早盘急拉事件。"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
NET = json.load(open(os.path.join(BASE, 'daily_network.json'), encoding='utf-8'))
def prev_close(code, day8):
    bars = NET.get(code) or []
    prior = [b for b in bars if int(str(b.get('date'))[:8]) < int(day8)]
    return float(prior[-1]['close']) if prior else 0

def limit_price(code, prev, name):
    rate = 0.20 if (code.startswith('30') or code.startswith('688')) else 0.10
    if 'ST' in (name or '').upper(): rate = 0.05
    return round(prev * (1 + rate), 2)

def calc_rise(points, i):
    if i < 5: return None
    seg = points[i - 5:i + 1]
    p = [x['price'] for x in seg]; v = [x.get('cumVol', 0) for x in seg]
    last = p[-1]
    pct = lambda b: (last - b) / b * 100 if b > 0 else 0
    vol_last = max(0, v[-1] - v[-2]); vol_avg5 = max(1, (v[-1] - v[0]) / 5)
    return {'r1': pct(p[-2]), 'r2': pct(p[-3]), 'r3': pct(p[-4]), 'r5': pct(p[0]),
            'volBoost': vol_last / vol_avg5}

FILES = [('data/minute1_20261221.json', '20261221'), ('data/minute1_20261222.json', '20261222')]
NAMES = {}

def main():
    stat = defaultdict(lambda: {'total': 0, 'hit': 0, 'early': 0, 'early_miss': 0, 'delay': []})
    detail = []
    for fn, day8 in FILES:
        d = json.load(open(os.path.join(BASE, os.path.basename(fn)), encoding='utf-8'))
        for code, srcs in d['data'].items():
            pts = [p for p in (srcs.get('tx') or srcs.get('ths') or srcs.get('east') or []) if '09:30' <= p['time'] <= '15:00']
            prev = prev_close(code, day8)
            if not prev or len(pts) < 30: continue
            lp = limit_price(code, prev, '')
            fired = set(); emitted = {}
            rush_events = []
            for i, x in enumerate(pts):
                if i > 30: break
                t, price = x['time'], x['price']
                chg = (price - prev) / prev * 100
                r = calc_rise(pts, i)
                # 当前引擎 fast_rise 口径 (min1)
                if r and r['r1'] >= 1.0 and r['volBoost'] >= 1.2 and 'fast_rise' not in fired:
                    fired.add('fast_rise'); emitted['fast_rise'] = t
                if price >= lp - 0.001 and 'sealed_limit' not in fired:
                    fired.add('sealed_limit'); emitted['sealed_limit'] = t
                elif 0 < (lp - price) / lp * 100 <= 1.0 and chg > 0 and 'near_limit' not in fired:
                    fired.add('near_limit'); emitted['near_limit'] = t
                # 真实急拉：1分钟涨幅≥1.0%（与引擎阈值同口径，仅看是否因分时bar不足/量能条件漏掉）
                if i >= 1 and (price - pts[i-1]['price']) / pts[i-1]['price'] * 100 >= 1.0:
                    rush_events.append((t, round((price - pts[i-1]['price']) / pts[i-1]['price'] * 100, 2),
                                        round(r['volBoost'], 2) if r else None, round(chg, 2)))
            print('\n%s %s 昨收%.2f 涨停%.2f | 引擎命中: %s' % (
                day8, code, prev, lp, emitted or '无'))
            for t, r1, vb, chg in rush_events:
                st = stat['rush']; st['total'] += 1
                is_early = t <= '09:35'
                if is_early: st['early'] += 1
                te = emitted.get('fast_rise')
                hit = te is not None and te <= t
                if hit:
                    st['hit'] += 1
                    st['delay'].append(int(t[:2])*60+int(t[3:5]) - (int(te[:2])*60+int(te[3:5])))
                else:
                    if is_early: st['early_miss'] += 1
                detail.append({'day': day8, 'code': code, 'time': t, 'r1': r1, 'volBoost': vb,
                               'chg': chg, 'engine_fast_rise': te, 'hit': hit})
                print('   急拉 %s 1min+%.2f%% 量能%s 涨幅%+.2f%% => 引擎fast_rise %s' % (
                    t, r1, vb, chg, te or '未触发'))
            if emitted:
                print('   封板/临近:', {k: v for k, v in emitted.items() if k != 'fast_rise'})
    st = stat['rush']
    print('\n===== 汇总：真实1分钟急拉 %d 次 | 引擎命中 %d (%.1f%%) | 漏报 %d | 09:30-09:35 漏报 %d/%d | 平均首报提前 %.1f分' % (
        st['total'], st['hit'], st['hit']/st['total']*100 if st['total'] else 0,
        st['total']-st['hit'], st['early_miss'], st['early'],
        sum(st['delay'])/len(st['delay']) if st['delay'] else 0))
    json.dump(detail, open(os.path.join(BASE, 'early_1m_detail.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

if __name__ == '__main__':
    main()
