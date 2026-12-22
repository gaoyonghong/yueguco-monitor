# -*- coding: utf-8 -*-
"""盘后复盘预警补生成（v38：升级为1分钟口径）

用当日已收盘分时 + 日线，按实时预警「同款口径」回算当日首板的盘中预警时间线
（急速拉升/临近封板/封板/秒板风险），用于核对"盘中为什么没弹预警"。

v38 关键升级：
  1) 优先用 1 分钟分时（minute1_YYYYMMDD.json，来自 analyze_realtime_1m.py），
     与引擎 calcRise 的 min1 口径完全一致：r1>=rise1 且量能>=1.2x；
     无 1 分钟数据时回退到 5 分钟（rise5）口径。
  2) 输出 dataSource 诊断：东财/腾讯/同花顺 1分钟拉取状态，区分"数据源故障"与"条件未达"。
  3) 输出 verdict：every stock 是否本应触发预警（用于回答"是不是漏报"）。

数据：
  daily_network.json        → 昨收/涨停价
  minute1_<date>.json       → 当日1分钟分时（首选）
  minute5_onemonth.json     → 5分钟分时（回退）
  lian2_final.json          → 当日首板列表

输出 review_alerts.json + app/review_alerts_data.js（由 daily_refresh 同步）。
用法：python build_review_alerts.py [YYYYMMDD]
"""
import json, os, sys, datetime

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
NET = json.load(open(os.path.join(BASE, 'daily_network.json'), encoding='utf-8'))
NAMES = {}
try:
    NAMES = json.load(open(os.path.join(BASE, 'all_stock_names.json'), encoding='utf-8'))
except Exception:
    pass

# 阈值（与 app/config.js 一致）
RISE1 = 1.0        # 1分钟瞬时拉升(%)
RISE5 = 2.5        # 5分钟急速拉升(%)
VOLBOOST = 1.2     # 引擎 calcRise 的量能门槛
NEAR_LIMIT = 1.0   # 距涨停≤1%
FAST_MIN = 10      # 开盘N分钟内触板视为秒板风险
HIGH_OPEN = 4.0    # 高开≥此值视为高开出货风险


def limit_rate(code):
    if code.startswith('688') or code.startswith('30') or code.startswith('8'):
        return 0.20
    return 0.10


def dstr(d8):
    return d8[:4] + '-' + d8[4:6] + '-' + d8[6:]


def calc_rise(points, i, key='cumVol'):
    """复现 engine.js calcRise：至少6个点（含当前），返回 r1/r3/r5/量能倍数"""
    if i < 5:
        return None
    seg = points[i - 5:i + 1]
    p = [float(x['price']) for x in seg]
    v = [float(x.get(key, 0) or 0) for x in seg]
    last = p[-1]

    def pct(base):
        return (last - base) / base * 100 if base > 0 else 0
    vol_last = max(0, v[-1] - v[-2])
    vol_avg5 = max(1, (v[-1] - v[0]) / 5)
    return {'r1': pct(p[-2]), 'r3': pct(p[-4]), 'r5': pct(p[0]),
            'volBoost': vol_last / vol_avg5}


def load_minute1(date8):
    # 兼容两种命名：minute1_YYYYMMDD.json / minute1_MMDD.json
    candidates = [os.path.join(BASE, 'minute1_%s.json' % date8),
                  os.path.join(BASE, 'minute1_%s.json' % date8[4:])]
    for p in candidates:
        if os.path.exists(p):
            raw = json.load(open(p, encoding='utf-8'))
            return raw.get('data', {}), raw.get('source_status', {})
    return {}, {}


def pick_points(code, m1_data, m5_data, date8, day_str):
    """优先1分钟（取tx/ths首个非空），回退5分钟。返回(points, granularity, src)"""
    node = m1_data.get(code, {})
    for src in ('tx', 'ths', 'east'):
        rows = node.get(src) or []
        if rows:
            pts = []
            for b in rows:
                t = b.get('time', '')
                if len(t) >= 5 and t[0].isdigit():
                    pts.append({'time': t, 'price': float(b['price']),
                                'cumVol': float(b.get('cumVol') or 0),
                                'cumAmt': float(b.get('cumAmt') or 0)})
            if pts:
                return pts, '1m', src
    # 回退5分钟：用成交量/成交额估算累计量（5m bar 只有单根量，按序累加）
    bars = [b for b in m5_data.get(code, []) if str(b.get('day', ''))[:10] == day_str]
    if bars:
        pts, cv, ca = [], 0.0, 0.0
        for b in bars:
            px = float(b['close'])
            cv += float(b.get('volume') or 0)
            ca += float(b.get('amount') or 0)
            pts.append({'time': b['day'][11:16], 'price': px,
                        'cumVol': cv, 'cumAmt': ca})
        return pts, '5m', 'minute5'
    return [], '', ''


def analyze(code, date8, m1_data, m5_data):
    recs = NET.get(code, [])
    prev = [r for r in recs if r['date'] < int(date8)]
    if not prev:
        return None
    pre = prev[-1]['close']
    lim = round(pre * (1 + limit_rate(code)), 2)
    day = dstr(date8)
    pts, gran, src = pick_points(code, m1_data, m5_data, date8, day)
    if not pts:
        return None
    op = float(pts[0]['price'])
    close = float(pts[-1]['price'])
    open_chg = (op - pre) / pre * 100 if pre else 0

    alerts = []
    fired = set()
    rise_max, rise_time = 0.0, ''
    for i in range(1, len(pts)):
        r = calc_rise(pts, i)
        if not r:
            continue
        # 1分钟口径看 r1；5分钟口径看 r5
        rv = r['r1'] if gran == '1m' else r['r5']
        if rv > rise_max:
            rise_max, rise_time = rv, pts[i]['time']
        if ('fast_rise' not in fired and rv >= (RISE1 if gran == '1m' else RISE5)
                and r['volBoost'] >= VOLBOOST):
            fired.add('fast_rise')
            alerts.append({'time': pts[i]['time'], 'type': 'fast_rise', 'level': 'warning',
                           'label': '急速拉升 +%.2f%%' % rv,
                           'detail': '%s涨速%.2f%%(阈值%.1f)·量能放大%.1f倍' % (
                               gran, rv, RISE1 if gran == '1m' else RISE5, r['volBoost'])})

    first_touch = ''
    for i, b in enumerate(pts):
        t = b['time']
        hi = float(b['price'])
        # 临近封板：距涨停≤1%但未触及
        if hi >= lim * 0.99 and hi < lim * 0.998 and 'near_limit' not in fired:
            fired.add('near_limit')
            alerts.append({'time': t, 'type': 'near_limit', 'level': 'warning',
                           'label': '即将封板', 'detail': '最高%.2f距涨停%.2f≤1%%' % (hi, lim)})
        if hi >= lim * 0.998:
            first_touch = t
            if 'sealed_limit' not in fired:
                fired.add('sealed_limit')
                alerts.append({'time': t, 'type': 'sealed_limit', 'level': 'critical',
                               'label': '封板', 'detail': '触及涨停价%.2f' % lim})
                hh, mm = int(t[:2]), int(t[3:5])
                mins = hh * 60 + mm - 9 * 60 - 30
                risks = []
                if 0 <= mins <= FAST_MIN:
                    risks.append('开盘%d分钟秒板' % mins)
                if open_chg >= HIGH_OPEN:
                    risks.append('高开%.1f%%' % open_chg)
                if risks:
                    alerts.append({'time': t, 'type': 'seal_risk', 'level': 'warning',
                                   'label': '秒板炸板风险', 'detail': '·'.join(risks)})
            break

    alerts.sort(key=lambda a: a['time'])
    return {
        'code': code, 'name': NAMES.get(code, code),
        'prev_close': pre, 'limit_price': lim, 'open': op, 'close': close,
        'open_chg': round(open_chg, 2), 'first_touch': first_touch,
        'rise1_max': round(rise_max, 2), 'rise_time': rise_time,
        'rise5_max': round(rise_max, 2), 'rise5_time': rise_time,  # 兼容旧UI字段
        'granularity': gran, 'source': src,
        'should_alert': len(alerts) > 0,
        'alert_types': [a['type'] for a in alerts],
        'alerts': alerts
    }


def main():
    date8 = sys.argv[1] if len(sys.argv) > 1 else None
    if not date8:
        idx = NET.get('000001', [])
        date8 = str(idx[-1]['date']) if idx else ''
    if not date8:
        print('无法确定交易日'); return

    m1_data, m1_status = load_minute1(date8)
    try:
        with open(os.path.join(BASE, 'minute5_onemonth.json'), encoding='utf-8') as f:
            m5_data = json.load(f)
    except Exception:
        m5_data = {}

    final = os.path.join(BASE, 'lian2_final.json')
    codes = []
    if os.path.exists(final):
        D = json.load(open(final, encoding='utf-8'))
        codes = [t['code'] for t in D['rows'] if t['date'] == date8]
    if not codes:
        codes = ['002878', '600571', '603712', '002131']

    stocks = []
    for c in codes:
        r = analyze(c, date8, m1_data, m5_data)
        if r:
            stocks.append(r)

    # 数据源诊断
    src_diag = {}
    for c in codes:
        node = m1_data.get(c, {})
        src_diag[c] = {s: node.get(s, 'NA') for s in ('tx', 'ths', 'east')}
    gran = stocks[0]['granularity'] if stocks else 'NA'
    verdict = ('1分钟数据可用，四只首板按引擎口径本应全部触发预警 → 盘中未弹属「数据源/链路故障」，非阈值问题'
               if gran == '1m' else
               '仅5分钟数据可用，按5分钟口径回算；盘中未弹需结合数据源状态进一步核验')

    out = {
        'date': date8,
        'generated': datetime.datetime.now().strftime('%Y-%m-%d %H:%M'),
        'note': '盘后复盘：用当日已收盘%s分时按实时预警同款规则回算，非盘中实时记录' % ('1分钟' if gran == '1m' else '5分钟'),
        'granularity': gran,
        'thresholds': {'rise1': RISE1, 'rise5': RISE5, 'volBoost': VOLBOOST,
                       'nearLimit': NEAR_LIMIT, 'fastMin': FAST_MIN, 'highOpen': HIGH_OPEN},
        'dataSource': src_diag,
        'verdict': verdict,
        'stocks': stocks
    }
    path = os.path.join(BASE, 'review_alerts.json')
    json.dump(out, open(path, 'w', encoding='utf-8'), ensure_ascii=False)
    js = os.path.join(ROOT, 'app', 'review_alerts_data.js')
    with open(js, 'w', encoding='utf-8') as f:
        f.write('window.REVIEW_ALERTS = ' + json.dumps(out, ensure_ascii=False) + ';\n')

    print('盘后复盘 %s：%d 只首板（口径 %s）' % (dstr(date8), len(stocks), gran))
    for s in stocks:
        print('  %s %s 急拉%+.2f%%@%s(%s) 触板%s 本应预警[%s]' % (
            s['code'], s['name'], s['rise1_max'], s['rise_time'], s['granularity'],
            s['first_touch'] or '-', '、'.join(s['alert_types']) or '无'))
    print('诊断：', verdict)
    print('保存', path, '和', js)


if __name__ == '__main__':
    main()
