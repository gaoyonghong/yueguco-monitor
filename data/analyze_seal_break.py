# -*- coding: utf-8 -*-
"""识别近一个月股池「10点前秒板→尾盘炸板」案例。
数据源：新浪5分钟线(22交易日) + 日线(前收)。
判定：
  1) 涨停价 = round(前收*(1+limit),2)，limit按代码(创/科20%,主板10%,ST5%近似用10%)
  2) 触板 = 5分钟 high >= 涨停价*0.995 (容差，覆盖分钟最高未精确打板价)
  3) 秒板 = 当日首次触板时间 <= 10:00
  4) 炸板 = 收盘价 < 涨停价*0.985 (收盘明显低于涨停价，即打开未封回)
"""
import json, os
from collections import defaultdict

BASE = os.path.dirname(os.path.abspath(__file__))
POOL = {s['code']: s['name'] for s in json.load(open(os.path.join(BASE, 'pool_current.json'), encoding='utf-8'))}
M5 = json.load(open(os.path.join(BASE, 'minute5_onemonth.json'), encoding='utf-8'))
DAY = json.load(open(os.path.join(BASE, 'daily_onemonth.json'), encoding='utf-8'))

def limit_rate(code, name=''):
    # 创业板注册制 300/301、科创板 688/689 → 20%；ST 主板 → 5%；其余主板 → 10%
    if code.startswith(('300', '301', '688', '689')):
        return 0.20
    if 'ST' in name:
        return 0.05
    return 0.10

def prev_close_map(bars):
    """日期 -> 前收（序列中上一交易日收盘）"""
    m = {}
    for i in range(1, len(bars)):
        d = bars[i]['day'][:10]
        m[d] = float(bars[i-1]['close'])
    return m

def hhmm(daystr):
    t = daystr[11:16]
    return t

def analyze():
    cases = []
    for code, name in POOL.items():
        m5 = M5.get(code, [])
        day = DAY.get(code, [])
        if not m5 or not day:
            continue
        pcmap = prev_close_map(day)
        lr = limit_rate(code, name)
        # 按日聚合5分钟bars
        byday = defaultdict(list)
        for b in m5:
            byday[b['day'][:10]].append(b)
        for d, bars in byday.items():
            pc = pcmap.get(d)
            if not pc or pc <= 0:
                continue
            zt = round(pc * (1 + lr), 2)
            bars.sort(key=lambda x: x['day'])
            touch = None
            for b in bars:
                if float(b['high']) >= zt * 0.995:
                    touch = b
                    break
            if not touch:
                continue
            ttime = hhmm(touch['day'])
            # 秒板：10:00 前首次触板
            if ttime > '10:00':
                continue
            last = bars[-1]
            close = float(last['close'])
            high = max(float(b['high']) for b in bars)
            # 炸板：收盘明显低于涨停价（打开未封回）
            if close >= zt * 0.985:
                continue  # 收盘封住
            fall = (zt - close) / zt * 100
            # 触板后是否回落：从涨停价回撤
            cases.append({
                'code': code, 'name': name, 'date': d,
                'prevClose': pc, 'limitPrice': zt, 'limitRate': lr,
                'firstTouch': ttime, 'close': close, 'high': high,
                'fallFromLimit': round(fall, 2),
                'chgClose': round((close - pc) / pc * 100, 2),
                'bars': bars
            })
    cases.sort(key=lambda x: (x['date'], x['firstTouch']))
    # 精简输出（不含bars）
    out = []
    for c in cases:
        d = {k: v for k, v in c.items() if k != 'bars'}
        # 分时路径：开盘/首封/触板后高点/尾盘
        bars = c['bars']
        d['open'] = float(bars[0]['open'])
        d['path'] = [
            {'t': hhmm(b['day']), 'p': float(b['close']), 'h': float(b['high'])}
            for b in bars[::3]  # 每15分钟采样
        ]
        out.append(d)
    json.dump(out, open(os.path.join(BASE, 'seal_break_cases.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'识别「10点前秒板→尾盘炸板」候选 {len(out)} 例')
    for c in out:
        print(f"  {c['date']} {c['code']} {c['name']:<6} 首触{c['firstTouch']} 涨停{c['limitPrice']} 收{c['close']} 回落{c['fallFromLimit']}%")

if __name__ == '__main__':
    analyze()
