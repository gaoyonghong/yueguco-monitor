# -*- coding: utf-8 -*-
"""通达信本地数据读取教学脚本
用途：读取本机 D:\\new_tdx 下的日线(.day)、分钟线(.lc1/.lc5)，并演示分笔的获取路径。
运行：python data/tdx_local_reader.py [股票代码]   例：python data/tdx_local_reader.py 600110
"""
import os, sys, struct, datetime

TDX = r'D:\new_tdx'


def mkt_of(code):
    """0=沪市 1=深市；6/9开头沪，其余深（简化，北交所另计）"""
    return 'sh' if code[0] in '69' else 'sz'


def day_date(v):
    """日线日期：YYYYMMDD 整数"""
    s = str(v)
    try:
        return datetime.datetime.strptime(s, '%Y%m%d').date()
    except ValueError:
        return None


def min_date(v):
    """分钟线日期：days since 2004-01-01 的位编码"""
    try:
        return datetime.date((v >> 11) + 2004, (v >> 7) & 0xF, v & 0x1F)
    except ValueError:
        return None


def read_day(code):
    """日线 .day：每条32字节
    0:日期u32  4:开u32(/100)  8:高  12:低  16:收  20:成交额f32  24:成交量u32
    """
    mkt = mkt_of(code)
    path = os.path.join(TDX, 'vipdoc', mkt, 'lday', '%s%s.day' % (mkt, code))
    if not os.path.exists(path):
        return None, path
    data = open(path, 'rb').read()
    rows = []
    for i in range(0, len(data) - 31, 32):
        b = data[i:i + 32]
        d = day_date(struct.unpack('<I', b[0:4])[0])
        if not d:
            continue
        op, hi, lo, cl = [struct.unpack('<I', b[o:o + 4])[0] / 100 for o in (4, 8, 12, 16)]
        amt = struct.unpack('<f', b[20:24])[0]
        vol = struct.unpack('<I', b[24:28])[0]
        rows.append((d, op, hi, lo, cl, amt, vol))
    return rows, path


def read_min(code, freq=5):
    """分钟线 .lc5(5分钟)/.lc1(1分钟)：每条32字节
    0:日期u16(位编码)  2:时间u16(分钟数)  4:价f32  8:量u32  12:额f32
    """
    mkt = mkt_of(code)
    sub = 'fzline' if freq == 5 else 'minline'
    ext = '.lc5' if freq == 5 else '.lc1'
    path = os.path.join(TDX, 'vipdoc', mkt, sub, '%s%s%s' % (mkt, code, ext))
    if not os.path.exists(path):
        return None, path
    data = open(path, 'rb').read()
    rows = []
    for i in range(0, len(data) - 31, 32):
        b = data[i:i + 32]
        dv, tv = struct.unpack('<HH', b[0:4])
        d = min_date(dv)
        if not d:
            continue
        price = struct.unpack('<f', b[4:8])[0]
        vol = struct.unpack('<I', b[8:12])[0]
        amt = struct.unpack('<f', b[12:16])[0]
        rows.append((d, '%02d:%02d' % (tv // 60, tv % 60), price, vol, amt))
    return rows, path


def summary(rows, kind):
    if not rows:
        print('  %s: 无数据' % kind)
        return
    days = sorted(set(r[0] for r in rows))
    print('  %s: %d 条 / %d 个交易日 / %s ~ %s' %
          (kind, len(rows), len(days), days[0], days[-1]))


def demo_pytdx(code, date_str):
    """分笔：本地无长期文件，需 pytdx 从服务器拉（pip install pytdx）
    注意：服务器对历史分笔有条数上限，通常只能取单日且需翻页，取不到一年。
    """
    print('\n[分笔获取演示] 需先 pip install pytdx')
    print('  from pytdx.hq import TdxHq_API')
    print('  from pytdx.params import TDXParams')
    print('  api = TdxHq_API()')
    print('  api.connect("119.147.212.81", 7709)')
    print('  # 翻页取单日全部分笔：')
    print('  start, all_ticks = 0, []')
    print('  while True:')
    print('      part = api.get_history_transaction_data(')
    print('          TDXParams.MARKET_SH, "%s", start, 2000, %s)' % (code, date_str))
    print('      if not part: break')
    print('      all_ticks += part; start += len(part)')
    print('      if len(part) < 2000: break')
    print('  api.disconnect()')
    print('  字段：time / price / vol(手) / buyorsell(1买0卖)')
    print('  限制：单次上限约2000条，服务器历史分笔只保留近期，拿不到一年。')


if __name__ == '__main__':
    code = sys.argv[1] if len(sys.argv) > 1 else '600110'
    print('通达信安装目录：', TDX)
    print('股票代码：', code, '市场：', mkt_of(code))
    print('\n[本地数据读取]')
    for freq, fn in [('日线', lambda: read_day(code)), ('5分钟', lambda: read_min(code, 5)), ('1分钟', lambda: read_min(code, 1))]:
        rows, path = fn()
        summary(rows, freq + '  ' + os.path.basename(path))
    demo_pytdx(code, '20261218')
