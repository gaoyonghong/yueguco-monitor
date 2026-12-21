# -*- coding: utf-8 -*-
"""根据 sell_strategy_result.json 生成：分档卖出策略研报HTML + 逐笔明细Excel"""
import json, os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
D = json.load(open(os.path.join(BASE, 'sell_strategy_result.json'), encoding='utf-8'))
H = D['hold_assume']
S = D['sell_assume']
DETAIL = D['detail_hold']
META = D['meta']
ORDER = ['低开<0', '平开0-2%', '高开2-4%', '高开4-6%', '高开>=6%']

up = Font(color='FFc62828'); down = Font(color='FF2e7d32')

# ============ Excel 明细 ============
wb = Workbook()
ws = wb.active
ws.title = '逐笔明细'
headers = ['日期', '排名', '代码', '名称', '首封时间', '首封时段', '高开幅度%(ret_open)',
           '策略动作', '策略收益%', '原竞价卖%', '持收盘%', '持2日%', '持3日%', '是否连板', '策略差额%']
ws.append(headers)
for c in range(1, len(headers) + 1):
    ws.cell(1, c).font = Font(bold=True, color='FFFFFF')
    ws.cell(1, c).fill = PatternFill('solid', fgColor='1a4d7a')
    ws.cell(1, c).alignment = Alignment(horizontal='center')
for d in DETAIL:
    dt = d['date']
    date_s = f'{dt[:4]}-{dt[4:6]}-{dt[6:]}' if len(dt) == 8 else dt
    r = [date_s, d['rank'], d['code'], d['name'], d['time'], d['slot'],
         d['ret_open'], d['action'], d['sret'], d['ret_open'], d['ret_close'],
         d['ret_2d'], d['ret_3d'], '连板' if d['is_lian'] else '', d['delta']]
    ws.append(r)
    rr = ws.max_row
    for col in (7, 9, 10, 11, 12, 13, 15):
        v = ws.cell(rr, col).value
        if isinstance(v, (int, float)):
            ws.cell(rr, col).font = up if v > 0 else (down if v < 0 else Font())

# 汇总sheet
ws2 = wb.create_sheet('分档汇总')
ws2.append(['高开档位', '样本数', '连板率%', '原竞价卖均收益%', '持有到收盘均收益%',
            '新策略均收益%', '新策略胜率%', '持2日均收益%', '持3日均收益%'])
for c in range(1, 10):
    ws2.cell(1, c).font = Font(bold=True, color='FFFFFF')
    ws2.cell(1, c).fill = PatternFill('solid', fgColor='1a4d7a')
for b in ORDER:
    x = H['by_bucket'][b]
    ws2.append([b, x['stat']['n'], x['lian_rate'], x['orig']['avg'], x['hold']['avg'],
                x['stat']['avg'], x['stat']['win_rate'], x['h2']['avg'], x['h3']['avg']])
# 总计行
ws2.append(['合计/整体', META['n'], round(sum(1 for d in DETAIL if d['is_lian']) / META['n'] * 100, 1),
            H['orig']['avg'], H['holdall']['avg'], H['overall']['avg'], H['overall']['win_rate'],
            round(sum(d['ret_2d'] for d in DETAIL) / META['n'], 2),
            round(sum(d['ret_3d'] for d in DETAIL) / META['n'], 2)])
for c in range(1, 10):
    ws2.cell(ws2.max_row, c).font = Font(bold=True)

xlsx_path = os.path.join(ROOT, '分档卖出策略_前两只首板收益明细.xlsx')
wb.save(xlsx_path)
print('[OK] Excel:', xlsx_path)

# ============ HTML 研报 ============
def cls(v):
    return 'up' if v > 0 else ('down' if v < 0 else '')

def sg(v, suffix='%'):
    return ('+' if v > 0 else '') + f'{v}{suffix}'

# KPI 卡片
def kpi(label, val, sub, color=''):
    return f'<div class="kpi"><div class="k-sub">{label}</div><div class="k-num {color}">{val}</div><div class="k-foot">{sub}</div></div>'

# 分档表
def bucket_table():
    s = '<table><tr><th class="l">高开档位</th><th>样本数</th><th>连板率</th><th>竞价卖</th><th>持收盘</th><th>持2日</th><th>持3日</th><th class="hl">新策略</th><th>策略胜率</th></tr>'
    for b in ORDER:
        x = H['by_bucket'][b]
        s += (f'<tr><td class="l"><b>{b}</b></td><td>{x["stat"]["n"]}</td>'
              f'<td>{x["lian_rate"]}%</td>'
              f'<td class="{cls(x["orig"]["avg"])}">{sg(x["orig"]["avg"])}</td>'
              f'<td class="{cls(x["hold"]["avg"])}">{sg(x["hold"]["avg"])}</td>'
              f'<td class="{cls(x["h2"]["avg"])}">{sg(x["h2"]["avg"])}</td>'
              f'<td class="{cls(x["h3"]["avg"])}">{sg(x["h3"]["avg"])}</td>'
              f'<td class="hl {cls(x["stat"]["avg"])}"><b>{sg(x["stat"]["avg"])}</b></td>'
              f'<td>{x["stat"]["win_rate"]}%</td></tr>')
    s += (f'<tr class="total"><td class="l"><b>整体</b></td><td>{META["n"]}</td>'
          f'<td>{round(sum(1 for d in DETAIL if d["is_lian"])/META["n"]*100,1)}%</td>'
          f'<td class="{cls(H["orig"]["avg"])}">{sg(H["orig"]["avg"])}</td>'
          f'<td class="{cls(H["holdall"]["avg"])}">{sg(H["holdall"]["avg"])}</td>'
          f'<td>-</td><td>-</td>'
          f'<td class="hl {cls(H["overall"]["avg"])}"><b>{sg(H["overall"]["avg"])}</b></td>'
          f'<td>{H["overall"]["win_rate"]}%</td></tr>')
    return s + '</table>'

def strategy_cards():
    items = [
        ('原策略 · 全部竞价卖', H['orig'], 'blue', '基准：无论高开多少，次日开盘价卖'),
        ('全部持有到收盘', H['holdall'], 'gray', '对照：全部拿到次日收盘'),
        ('用户策略 · 4-6%按持有', H['overall'], 'gold', '主口径：4-6%归入持有'),
        ('用户策略 · 4-6%按竞价卖', S['overall'], 'gold', '敏感性：4-6%归入竞价卖'),
    ]
    s = '<div class="strat-grid">'
    for name, v, color, sub in items:
        s += (f'<div class="strat-card {color}"><div class="st-name">{name}</div>'
              f'<div class="st-avg {cls(v["avg"])}">{sg(v["avg"])}</div>'
              f'<div class="st-meta">胜率 {v["win_rate"]}% · 总收益 {v["total"]}%</div>'
              f'<div class="st-sub">{sub}</div></div>')
    return s + '</div>'

# 关键子样本
def subs_table():
    labels = {
        '2-4%秒板持有': '高开2-4% · 秒板 → 持有',
        '2-4%非秒板竞价卖': '高开2-4% · 非秒板 → 竞价卖',
        '>=6%连板': '高开≥6% · 连板 → 持有到收盘',
        '>=6%未连板': '高开≥6% · 未连板 → 持有到收盘',
        '>=6%连板持2日': '高开≥6% · 连板 → 持有2日',
        '>=6%连板持3日': '高开≥6% · 连板 → 持有3日',
        '>=6%未连板持2日': '高开≥6% · 未连板 → 持有2日',
    }
    s = '<table><tr><th class="l">子样本</th><th>笔数</th><th>胜率</th><th>平均收益</th></tr>'
    for k, v in H['subs'].items():
        s += (f'<tr><td class="l">{labels.get(k,k)}</td><td>{v["n"]}</td>'
              f'<td>{v["win_rate"]}%</td><td class="{cls(v["avg"])}"><b>{sg(v["avg"])}</b></td></tr>')
    return s + '</table>'

html = f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>分档竞价卖出策略 · 前两只首板收益研究</title>
<style>
  :root{{--up:#c62828;--down:#2e7d32;--ink:#1a2330;--sub:#5a6675;--line:#e3e8ee;--bg:#f5f7fa;--card:#fff;--accent:#1a4d7a;--gold:#b8860b;}}
  *{{box-sizing:border-box;}}
  body{{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;line-height:1.75;font-size:15px;}}
  .wrap{{max-width:1120px;margin:0 auto;padding:32px 22px 80px;}}
  header.hero{{background:linear-gradient(135deg,#15324f 0%,#245b86 100%);color:#fff;border-radius:16px;padding:38px 42px;margin-bottom:24px;box-shadow:0 8px 28px rgba(20,50,80,.22);}}
  header.hero h1{{margin:0 0 10px;font-size:28px;letter-spacing:.5px;}}
  header.hero .meta{{opacity:.9;font-size:14px;}}
  header.hero .badge{{display:inline-block;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.3);padding:4px 12px;border-radius:20px;font-size:12px;margin-right:8px;margin-top:14px;}}
  .card{{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:24px 28px;margin-bottom:20px;box-shadow:0 2px 10px rgba(30,50,70,.04);}}
  h2{{font-size:20px;margin:0 0 16px;padding-left:12px;border-left:4px solid var(--accent);color:#12243a;}}
  h3{{font-size:16px;margin:20px 0 8px;color:#1a3a5c;}}
  p{{margin:8px 0;}}
  .tldr{{background:linear-gradient(180deg,#fffdf6,#fff9ea);border:1px solid #f0dfae;}}
  .tldr .verdict{{font-size:15.5px;font-weight:600;color:#6b4e05;line-height:1.9;}}
  .kpi-grid{{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:18px 0 4px;}}
  .kpi{{background:#fff;border:1px solid var(--line);border-radius:12px;padding:16px 14px;text-align:center;}}
  .k-sub{{font-size:12.5px;color:var(--sub);}}
  .k-num{{font-size:26px;font-weight:700;line-height:1.3;}}
  .k-foot{{font-size:11.5px;color:var(--sub);margin-top:2px;}}
  .strat-grid{{display:grid;grid-template-columns:repeat(2,1fr);gap:14px;}}
  .strat-card{{border:1px solid var(--line);border-radius:12px;padding:16px 18px;background:#fbfcfe;}}
  .strat-card.blue{{border-left:4px solid #1a4d7a;}}
  .strat-card.gold{{border-left:4px solid var(--gold);background:#fffdf7;}}
  .strat-card.gray{{border-left:4px solid #8895a5;}}
  .st-name{{font-weight:600;font-size:14.5px;}}
  .st-avg{{font-size:27px;font-weight:700;margin:6px 0 2px;}}
  .st-meta{{font-size:12.5px;color:var(--sub);}}
  .st-sub{{font-size:12px;color:#98a2ae;margin-top:6px;}}
  table{{width:100%;border-collapse:collapse;margin:10px 0;font-size:13.5px;}}
  th,td{{padding:9px 8px;text-align:center;border-bottom:1px solid var(--line);}}
  th{{background:#eef3f8;color:#26415c;font-weight:600;}}
  td.l,th.l{{text-align:left;}}
  td.hl,th.hl{{background:#fffbf0;}}
  tr.total td{{background:#f0f4f8;border-top:2px solid #c8d6e2;}}
  .up{{color:var(--up);}} .down{{color:var(--down);}}
  .rule-box{{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;}}
  .rule{{border:1px solid var(--line);border-radius:10px;padding:14px 16px;background:#fbfcfe;}}
  .rule .t{{font-weight:700;color:#173a5e;margin-bottom:4px;}}
  .rule .d{{font-size:13px;color:var(--sub);}}
  .rule.hold{{border-left:4px solid var(--up);}} .rule.watch{{border-left:4px solid var(--gold);}}
  .rule.sell{{border-left:4px solid var(--down);}}
  .warn{{background:#fff6f5;border:1px solid #f4cfca;border-radius:10px;padding:14px 18px;color:#7a2b22;font-size:14px;}}
  .insight{{background:#f4f9ff;border:1px solid #cfe0f0;border-radius:10px;padding:14px 18px;color:#12405f;font-size:14px;}}
  ul{{margin:8px 0;padding-left:22px;}} li{{margin:5px 0;}}
  .foot{{text-align:center;color:#98a2ae;font-size:12px;margin-top:30px;line-height:1.9;}}
</style>
</head>
<body>
<div class="wrap">
<header class="hero">
  <h1>分档竞价卖出策略 · 前两只首板收益研究</h1>
  <div class="meta">月股池 125 只 · 每个交易日首封最早的前两只首板 · 涨停价买入 · {META['n']} 笔样本 / {META['days']} 个交易日</div>
  <div>
    <span class="badge">策略来源：用户四档卖出规则</span>
    <span class="badge">高开口径：相对涨停买入价</span>
    <span class="badge">秒板阈值：≤09:35</span>
  </div>
</header>

<div class="card tldr">
  <h2>核心结论（先看这里）</h2>
  <div class="verdict">
    按你给的四档卖出策略回测，{META['n']} 笔首板的整体收益为 <span class="{cls(H['overall']['avg'])}"><b>{sg(H['overall']['avg'])}</b></span>（胜率 {H['overall']['win_rate']}%），
    <b>低于原策略「一律次日竞价卖」的 {sg(H['orig']['avg'])}（胜率 {H['orig']['win_rate']}%）</b>。<br>
    原因很直接：涨停买入的成本已经贴近涨停价，次日高开本身就把预期收益兑现了；<b>此时继续持有到收盘，多数会回吐</b>——尤其高开≥6%的票，竞价卖 {sg(H['by_bucket']['高开>=6%']['orig']['avg'])}，持有到收盘只剩 {sg(H['by_bucket']['高开>=6%']['hold']['avg'])}。<br>
    唯一「持有更优」的细分是：<b>高开≥6%且当日成功连板</b>的 19 笔，持有到收盘 {sg(H['subs']['>=6%连板']['avg'])}、持有到 2 日 {sg(H['subs']['>=6%连板持2日']['avg'])}，明显高于竞价卖。但这是<b>事后才能确认</b>的，无法在竞价时点预知。
  </div>
</div>

<div class="card">
  <h2>一、你的四档卖出策略（落地口径）</h2>
  <div class="rule-box">
    <div class="rule hold"><div class="t">① 高开 ≥6% → 强烈持有</div><div class="d">连板率 33-60%，叠加秒板达 63%；除非一字开板秒砸，否则持有。回测映射：持有到次日收盘（ret_close）。</div></div>
    <div class="rule watch"><div class="t">② 高开 2-4% → 观察</div><div class="d">连板率 21.8%，看首封质量：秒板可持、上午板竞价卖。回测映射：首封≤09:35 持有到收盘，其余竞价卖。</div></div>
    <div class="rule sell"><div class="t">③ 平开 0-2% → 竞价卖</div><div class="d">落袋为安。回测映射：次日开盘价卖（ret_open）。连板率 9.8%。</div></div>
    <div class="rule sell"><div class="t">④ 低开 &lt;0 → 坚决卖</div><div class="d">连板率 3.3%，120 笔仅 4 笔连板，秒板也救不回。回测映射：无条件竞价卖。</div></div>
  </div>
  <p style="color:var(--sub);font-size:13px;margin-top:14px;">※ 高开 4-6% 你的规则未明确（样本 33 笔、连板率 33.3%）。报告同时给出「按持有」与「按竞价卖」两种假设，主口径采用「持有」。</p>
</div>

<div class="card">
  <h2>二、四种策略整体表现对比</h2>
  {strategy_cards()}
  <div class="insight" style="margin-top:16px;">
    <b>解读：</b>在涨停价买入的前提下，「竞价卖」是收益最高的统一动作（{sg(H['orig']['avg'])}）。
    任何形式的「持有」都会拉低整体收益——因为高开溢价已在开盘价兑现，而持收盘要承担回落风险。
    你策略里的「持有」，本质上是在<b>用一部分确定的收益去博连板的不确定性</b>。
  </div>
</div>

<div class="card">
  <h2>三、分档明细（4-6% 按持有假设）</h2>
  {bucket_table()}
  <p style="color:var(--sub);font-size:13px;">持2日/持3日：买入后第2/第3个交易日收盘卖出的收益。整体收益按策略口径计算，非简单平均。</p>
</div>

<div class="card">
  <h2>四、关键子样本：什么时候「持有」才划算</h2>
  {subs_table()}
  <div class="insight" style="margin-top:14px;">
    <b>最有价值的发现：</b>高开≥6% 的 37 笔里，19 笔当日连板、18 笔没连板，走势完全分化——
    连板的持有到收盘 {sg(H['subs']['>=6%连板']['avg'])}、持2日 {sg(H['subs']['>=6%连板持2日']['avg'])}；
    未连板的持有到收盘却是 {sg(H['subs']['>=6%未连板']['avg'])}。<br>
    <b>所以「高开≥6%就持有」这个规则本身赚不到超额收益——真正要判断的是「能不能连板」。</b>
    结合之前的连板环境研究，可加一个事前过滤：高开≥6% + 秒板/早盘封板 + 大盘站上20日线 + 板块联动≥2只，
    这类条件下连板率显著更高，才值得持有博连板。
  </div>
</div>

<div class="card">
  <h2>五、策略建议</h2>
  <ul>
    <li><b>默认竞价卖</b>：平开、低开、以及无法确认连板的高开票，次日开盘价卖，这是数据上收益最高的稳健动作。</li>
    <li><b>持有要带条件</b>：仅在「高开≥6% + 秒板/早盘首封 + 大盘站上20日线 + 板块联动」同时满足时才持有博连板；单纯高开不足以支撑持有。</li>
    <li><b>持有也要设退出</b>：持有后若当日未能封板（连板失败），次日竞价无条件卖——未连板的持有收益为负，拖累明显。</li>
    <li><b>高开2-4%的秒板持有</b>：样本 13 笔均收益 {sg(H['subs']['2-4%秒板持有']['avg'])}，略高于非秒板竞价卖 {sg(H['subs']['2-4%非秒板竞价卖']['avg'])}，但优势很小，可作为可选增强。</li>
    <li><b>4-6%区间</b>：两种假设下策略收益 {sg(H['overall']['avg'])} / {sg(S['overall']['avg'])}，按竞价卖更优，倾向归入竞价卖。</li>
  </ul>
</div>

<div class="foot">
  数据来源：本地通达信日线 · 月股池首板回测 · 连板环境分析<br>
  收益均为相对涨停买入价的百分比 · 未计交易成本与滑点<br>
  免责声明：本研究为技术统计分析，不构成投资建议；市场有风险，投资需谨慎。
</div>
</div>
</body>
</html>'''

html_path = os.path.join(ROOT, '分档卖出策略_前两只首板收益研究.html')
open(html_path, 'w', encoding='utf-8').write(html)
print('[OK] HTML:', html_path)
