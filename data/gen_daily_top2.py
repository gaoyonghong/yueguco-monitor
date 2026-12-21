# -*- coding: utf-8 -*-
"""
每日首板前两只 · 隔日竞价卖 回测表生成器
口径：月股池125只 / 每日首封时间最早的前两只首板 / 涨停价买入→次日开盘价卖出
输出：xlsx（每日明细 + 月度汇总 + 总体统计 + 说明）
"""
import json, glob, os
from collections import defaultdict
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)

def load_firsttime():
    """合并所有首封时间数据 -> {code: {date: (time, type, fund)}}"""
    merged = {}
    # 手工采集的部分
    p = os.path.join(BASE, 'firsttime', 'partial.json')
    if os.path.exists(p):
        raw = json.load(open(p, encoding='utf-8'))
        for code, rows in raw.items():
            d = {}
            for r in rows:
                if len(r) >= 3:
                    d[str(r[0]).replace('-', '')] = (r[1], r[2], r[3] if len(r) > 3 else 0)
            merged[code] = d
    # 子代理采集的 group*.json
    for f in glob.glob(os.path.join(BASE, 'firsttime', 'group*.json')):
        raw = json.load(open(f, encoding='utf-8'))
        for code, rows in raw.items():
            d = merged.setdefault(code, {})
            for r in rows:
                if len(r) >= 3:
                    date = str(r[0]).replace('-', '')
                    t = r[1]; tm = r[2]; fund = r[3] if len(r) > 3 else 0
                    if date not in d:  # 不覆盖已有
                        d[date] = (t, tm, fund)
    return merged

def time_to_sec(t):
    try:
        parts = str(t).split(':')
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    except Exception:
        return 99999

def main():
    ft = load_firsttime()
    bt = json.load(open(os.path.join(BASE, 'backtest_result.json'), encoding='utf-8'))
    names = json.load(open(os.path.join(BASE, 'stock_names.json'), encoding='utf-8'))
    trades = bt['trades']

    # 为每笔首板匹配首封时间（仅"涨停"类型，排除"曾涨停"）
    enriched = []
    for t in trades:
        code = t['code']; date = str(t['date'])
        info = ft.get(code, {}).get(date)
        if not info:
            continue
        typ, tm, fund = info
        if typ != '涨停':   # 曾涨停不算封板
            continue
        enriched.append({
            'code': code, 'name': names.get(code, code), 'date': date,
            'time': tm, 'sec': time_to_sec(tm), 'fund': fund,
            'buy': t['buy'], 'ret_open': t['ret_open'],
            'ret_close': t.get('ret_close', 0), 'pos60': t.get('pos60'),
            'vol_ratio': t.get('vol_ratio'), 'idx_chg': t.get('idx_chg')
        })

    # 按日期分组，取首封最早的前两只
    byday = defaultdict(list)
    for e in enriched:
        byday[e['date']].append(e)
    top2 = []
    for date in sorted(byday):
        rows = sorted(byday[date], key=lambda x: x['sec'])[:2]
        for rank, r in enumerate(rows, 1):
            r = dict(r); r['rank'] = rank
            top2.append(r)

    # 统计
    n = len(top2)
    wins = sum(1 for r in top2 if r['ret_open'] > 0)
    avg = sum(r['ret_open'] for r in top2) / n if n else 0
    total = sum(r['ret_open'] for r in top2)
    maxwin = max((r['ret_open'] for r in top2), default=0)
    maxloss = min((r['ret_open'] for r in top2), default=0)

    # 按rank分组统计
    rank_stat = {}
    for rk in (1, 2):
        sub = [r for r in top2 if r['rank'] == rk]
        if sub:
            rank_stat[rk] = {
                'n': len(sub), 'win': sum(1 for r in sub if r['ret_open'] > 0) / len(sub) * 100,
                'avg': sum(r['ret_open'] for r in sub) / len(sub)
            }

    # 月度汇总
    monthly = defaultdict(list)
    for r in top2:
        m = r['date'][:6]
        monthly[m].append(r['ret_open'])

    # 按首封时段统计
    def slot(tm):
        s = time_to_sec(tm)
        if s <= 9 * 3600 + 35 * 60: return '早盘秒板(≤09:35)'
        if s <= 10 * 3600: return '早盘(09:35-10:00)'
        if s <= 11 * 3600 + 30 * 60: return '上午(10:00-11:30)'
        return '下午(13:00-15:00)'
    slot_stat = defaultdict(list)
    for r in top2:
        slot_stat[slot(r['time'])].append(r['ret_open'])

    print(f'匹配到首封时间的首板: {len(enriched)} 笔, 涉及 {len(ft)} 只票')
    print(f'每日前两只样本: {n} 笔, 胜率 {wins/n*100 if n else 0:.1f}%, 均收益 {avg:.2f}%')
    print('按排名:', {k: (v['n'], round(v['win'],1), round(v['avg'],2)) for k,v in rank_stat.items()})

    # ===== 生成 Excel =====
    wb = Workbook()
    thin = Side(style='thin', color='D0D7DE')
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    hdr_fill = PatternFill('solid', fgColor='1F3864')
    hdr_font = Font(color='FFFFFF', bold=True, size=10)
    up_font = Font(color='C00000', bold=True)
    down_font = Font(color='008000', bold=True)
    title_font = Font(bold=True, size=14, color='1F3864')

    # --- Sheet1 每日明细 ---
    ws = wb.active
    ws.title = '每日首板前两只'
    headers = ['日期', '排名', '代码', '名称', '首封时间', '封单额(万)', '买入价(涨停)',
               '次日开盘收益%', '次日收盘收益%', '60日分位%', '量比', '大盘涨幅%', '结果']
    ws.append(headers)
    for c in range(1, len(headers) + 1):
        cell = ws.cell(1, c); cell.fill = hdr_fill; cell.font = hdr_font
        cell.alignment = Alignment(horizontal='center', vertical='center'); cell.border = border
    for r in top2:
        date = r['date']
        date_fmt = f"{date[:4]}-{date[4:6]}-{date[6:]}"
        row = [date_fmt, r['rank'], r['code'], r['name'], r['time'],
               round(r['fund'], 2) if r['fund'] else '', round(r['buy'], 2),
               round(r['ret_open'], 2), round(r['ret_close'], 2),
               round(r['pos60'] * 100, 1) if r['pos60'] is not None else '',
               r['vol_ratio'], r['idx_chg'], '盈' if r['ret_open'] > 0 else '亏']
        ws.append(row)
        rr = ws.max_row
        for c in range(1, len(headers) + 1):
            ws.cell(rr, c).border = border
            ws.cell(rr, c).alignment = Alignment(horizontal='center')
        ws.cell(rr, 8).font = up_font if r['ret_open'] > 0 else down_font
        ws.cell(rr, 13).font = up_font if r['ret_open'] > 0 else down_font
    widths = [12, 6, 9, 11, 11, 12, 13, 14, 14, 11, 8, 11, 6]
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = 'A2'
    ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{ws.max_row}"

    # --- Sheet2 总体统计 ---
    ws2 = wb.create_sheet('总体统计')
    ws2['A1'] = '每日首板前两只 · 隔日竞价卖 总体统计'
    ws2['A1'].font = title_font
    ws2.merge_cells('A1:D1')
    stats = [
        ['指标', '数值', '说明', ''],
        ['样本区间', f"{min(byday)[:4]}-{min(byday)[4:6]}-{min(byday)[6:]} ~ {max(byday)[:4]}-{max(byday)[4:6]}-{max(byday)[6:]}", '', ''],
        ['交易日数', len(byday), '每日首板≥1且有首封时间', ''],
        ['总交易笔数', n, '每日最多取前两只', ''],
        ['盈利笔数', wins, '', ''],
        ['胜率', f'{wins/n*100:.1f}%' if n else '-', '次日开盘价卖出收益>0', ''],
        ['平均收益率', f'{avg:.2f}%', '单笔平均', ''],
        ['累计收益率', f'{total:.2f}%', '单利累加(未计复利)', ''],
        ['最大单笔盈利', f'{maxwin:.2f}%', '', ''],
        ['最大单笔亏损', f'{maxloss:.2f}%', '', ''],
        ['', '', '', ''],
        ['按排名', '笔数', '胜率', '平均收益'],
    ]
    for rk in (1, 2):
        if rk in rank_stat:
            s = rank_stat[rk]
            stats.append([f'第{rk}早封板', s['n'], f"{s['win']:.1f}%", f"{s['avg']:.2f}%"])
    for row in stats:
        ws2.append(row)
    for c in range(1, 5):
        cell = ws2.cell(2, c); cell.fill = hdr_fill; cell.font = hdr_font
    # 找到"按排名"行并加粗
    for r in range(1, ws2.max_row + 1):
        if ws2.cell(r, 1).value == '按排名':
            for c in range(1, 5):
                ws2.cell(r, c).fill = hdr_fill; ws2.cell(r, c).font = hdr_font
    for col, w in zip('ABCD', [18, 30, 26, 16]):
        ws2.column_dimensions[col].width = w

    # 首封时段统计
    base_row = ws2.max_row + 2
    ws2.cell(base_row, 1, '按首封时段').font = Font(bold=True, size=11, color='1F3864')
    ws2.cell(base_row + 1, 1, '时段'); ws2.cell(base_row + 1, 2, '笔数')
    ws2.cell(base_row + 1, 3, '胜率'); ws2.cell(base_row + 1, 4, '平均收益')
    for c in range(1, 5):
        ws2.cell(base_row + 1, c).fill = hdr_fill; ws2.cell(base_row + 1, c).font = hdr_font
    order = ['早盘秒板(≤09:35)', '早盘(09:35-10:00)', '上午(10:00-11:30)', '下午(13:00-15:00)']
    for i, slot_name in enumerate(order):
        vals = slot_stat.get(slot_name, [])
        if vals:
            r = base_row + 2 + i
            ws2.cell(r, 1, slot_name)
            ws2.cell(r, 2, len(vals))
            ws2.cell(r, 3, f'{sum(1 for v in vals if v > 0)/len(vals)*100:.1f}%')
            ws2.cell(r, 4, f'{sum(vals)/len(vals):.2f}%')

    # --- Sheet3 月度汇总 ---
    ws3 = wb.create_sheet('月度汇总')
    ws3.append(['月份', '笔数', '胜率', '平均收益%', '累计收益%'])
    for c in range(1, 6):
        ws3.cell(1, c).fill = hdr_fill; ws3.cell(1, c).font = hdr_font
    for m in sorted(monthly):
        vals = monthly[m]
        ws3.append([f'{m[:4]}-{m[4:]}', len(vals),
                    f'{sum(1 for v in vals if v>0)/len(vals)*100:.1f}%',
                    round(sum(vals)/len(vals), 2), round(sum(vals), 2)])
    for col, w in zip('ABCDE', [12, 10, 10, 14, 14]):
        ws3.column_dimensions[col].width = w
    ws3.freeze_panes = 'A2'

    # --- Sheet4 说明 ---
    ws4 = wb.create_sheet('口径说明')
    notes = [
        ['每日首板前两只 · 隔日竞价卖 回测说明', ''],
        ['', ''],
        ['样本池', '通达信自定义板块「月股池」YGC.blk，125只成分股'],
        ['时间区间', '2025-12-08 ~ 2026-12-07（近一年）'],
        ['首板定义', '连续涨停的第一天（前一日未涨停）'],
        ['排序口径', '同一交易日内，按「首次封板时间」升序取最早的前两只；仅统计实际封住的涨停，排除「曾涨停」(炸板)'],
        ['买入价', '首板涨停价（打板成交价）'],
        ['卖出价', '次日集合竞价开盘价'],
        ['收益率', '(次日开盘价 - 涨停买入价) / 涨停买入价 × 100%'],
        ['胜率', '收益率 > 0 的交易笔数 / 总笔数'],
        ['首封时间来源', '通达信涨停专题（F10涨停分析），精确到秒'],
        ['行情来源', '本地通达信日线数据（收盘价/开盘价）'],
        ['', ''],
        ['重要提示', '首封时间数据覆盖度取决于通达信历史记录完整性；未匹配到首封时间的首板不纳入「前两只」排序'],
        ['风险提示', '本表基于历史数据回测，仅供研究参考，不构成投资建议。打板为高风险交易，实盘还需考虑滑点、封单能否成交、题材持续性等因素。过往表现不预示未来收益。'],
    ]
    for row in notes:
        ws4.append(row)
    ws4['A1'].font = title_font
    ws4.column_dimensions['A'].width = 18
    ws4.column_dimensions['B'].width = 95
    for r in range(1, ws4.max_row + 1):
        ws4.cell(r, 2).alignment = Alignment(wrap_text=True, vertical='top')
        ws4.cell(r, 1).font = Font(bold=True) if ws4.cell(r, 1).value else Font()

    out = os.path.join(ROOT, '每日首板前两只_隔日竞价卖回测.xlsx')
    wb.save(out)
    print('已生成:', out)

    # 同时输出统计JSON供HTML使用
    summary = {
        'n': n, 'days': len(byday), 'wins': wins,
        'win_rate': round(wins / n * 100, 1) if n else 0,
        'avg': round(avg, 2), 'total': round(total, 2),
        'maxwin': round(maxwin, 2), 'maxloss': round(maxloss, 2),
        'rank_stat': {str(k): {kk: round(vv, 2) if isinstance(vv, float) else vv for kk, vv in v.items()} for k, v in rank_stat.items()},
        'monthly': {m: {'n': len(v), 'win': round(sum(1 for x in v if x>0)/len(v)*100,1), 'avg': round(sum(v)/len(v),2)} for m, v in sorted(monthly.items())},
        'slot_stat': {k: {'n': len(v), 'win': round(sum(1 for x in v if x>0)/len(v)*100,1), 'avg': round(sum(v)/len(v),2)} for k, v in slot_stat.items()},
        'top2': [{k: (round(v,2) if isinstance(v,float) else v) for k,v in r.items()} for r in top2],
        'coverage': {'matched': len(enriched), 'codes': len(ft)}
    }
    json.dump(summary, open(os.path.join(BASE, 'daily_top2_summary.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('统计JSON已保存')

if __name__ == '__main__':
    main()
