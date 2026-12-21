# -*- coding: utf-8 -*-
"""渲染前两只首板 T+1 分时交易收益率研报 + Excel明细"""
import json, os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
R = json.load(open(os.path.join(BASE, 'minute_trade_result.json'), encoding='utf-8'))
META = R['meta']; TIMES = META['times']; BK = META['buckets']

def cls(v): return 'up' if v > 0 else ('down' if v < 0 else '')
def sg(v): return ('+' if v > 0 else '') + f'{v:.2f}%'

# ---------- SVG 收益曲线 ----------
def svg_curve(curves, title):
    """curves: [(label, [(t,avg)...], color)]"""
    W, H, PL, PR, PT, PB = 680, 260, 44, 16, 20, 44
    xs = list(range(len(TIMES)))
    allv = [v for _,c,_ in curves for _,v in c]
    vmax = max(allv + [0]); vmin = min(allv + [0])
    pad = (vmax - vmin) * 0.12 or 1
    vmax += pad; vmin -= pad
    def X(i): return PL + (W-PL-PR) * i/(len(TIMES)-1)
    def Y(v): return PT + (H-PT-PB) * (vmax - v)/(vmax - vmin)
    s = [f'<svg viewBox="0 0 {W} {H}" width="100%" style="max-width:{W}px">']
    # 网格 + 0轴
    for gv in [v for v in [vmax, 0, vmin]]:
        y = Y(gv)
        s.append(f'<line x1="{PL}" y1="{y:.1f}" x2="{W-PR}" y2="{y:.1f}" stroke="{"#94a3b8" if abs(gv)<0.001 else "#334155"}" stroke-width="{1 if abs(gv)<0.001 else 0.6}" stroke-dasharray="{"" if abs(gv)<0.001 else "3 3"}"/>')
        s.append(f'<text x="{PL-6}" y="{y+3:.1f}" text-anchor="end" font-size="9" fill="#64748b">{gv:.1f}%</text>')
    # x标签(隔一个显示)
    for i,t in enumerate(TIMES):
        if i % 2 == 0 or i == len(TIMES)-1:
            s.append(f'<text x="{X(i):.1f}" y="{H-PB+14}" text-anchor="middle" font-size="8.5" fill="#64748b" transform="rotate(-35 {X(i):.1f} {H-PB+14})">{t}</text>')
    for label, c, color in curves:
        pts = ' '.join(f'{X(i):.1f},{Y(v):.1f}' for i,(t,v) in enumerate(c))
        s.append(f'<polyline points="{pts}" fill="none" stroke="{color}" stroke-width="2" stroke-linejoin="round"/>')
        for i,(t,v) in enumerate(c):
            s.append(f'<circle cx="{X(i):.1f}" cy="{Y(v):.1f}" r="2.4" fill="{color}"/>')
    s.append('</svg>')
    legend = ' &nbsp; '.join(f'<span style="color:{co}">■ {lb}</span>' for lb,_,co in curves)
    return f'<div class="chart"><div class="chart-t">{title}</div>{"".join(s)}<div class="legend">{legend}</div></div>'

# ---------- 表格生成 ----------
def curve_table():
    h = '<table><tr><th>时点</th>' + ''.join(f'<th>{t}</th>' for t in TIMES) + '</tr>'
    h += '<tr><td class="l">平均收益</td>' + ''.join(f'<td class="{cls(c["avg"])}">{sg(c["avg"])}</td>' for c in R['curve_all']) + '</tr>'
    h += '<tr><td class="l">正收益占比</td>' + ''.join(f'<td>{c["win"]:.0f}%</td>' for c in R['curve_all']) + '</tr></table>'
    return h

def rank_table():
    h = '<table><tr><th>排名</th><th>交易方案</th><th>均收益</th><th>胜率</th><th>中位数</th><th>累计</th></tr>'
    for i, r in enumerate(R['rank_all'], 1):
        h += f'<tr><td>{i}</td><td class="l">{r["name"]}</td><td class="{cls(r["avg"])}"><b>{sg(r["avg"])}</b></td><td>{r["win"]:.1f}%</td><td class="{cls(r["med"])}">{sg(r["med"])}</td><td>{r["total"]:.1f}%</td></tr>'
    h += '</table>'
    return h

def matrix_table():
    names = R['strategy_names']
    keep = ['竞价卖(开盘)','09:45卖','收盘卖','移动止盈回落0.5%','移动止盈回落1.0%','博弈连板(封板持有)']
    h = '<table><tr><th>档位</th>' + ''.join(f'<th>{n.replace("移动止盈回落","止盈")}</th>' for n in keep) + '<th>该档最优</th></tr>'
    for b in BK:
        rows = R['matrix'][b]
        d = {r['name']: r for r in rows}
        best = rows[0]
        h += f'<tr><td class="l"><b>{b}</b><br><small>n={rows[0]["n"]}</small></td>'
        for n in keep:
            r = d.get(n)
            if r:
                mark = ' ★' if n == best['name'] else ''
                h += f'<td class="{cls(r["avg"])}">{sg(r["avg"])}{mark}</td>'
            else:
                h += '<td>-</td>'
        h += f'<td class="l">{best["name"]} {sg(best["avg"])}</td></tr>'
    h += '</table>'
    return h

def sens_table():
    h = '<table><tr><th>执行价假设</th><th>均收益</th><th>胜率</th><th>说明</th></tr>'
    desc = {'trigger':'乐观：精确卖在 峰值-0.5% 触发价',
            'mid':'中性：触发价与该15分钟收盘价均值',
            'close':'悲观：按回落那根15分钟收盘价成交'}
    for k, lab in [('trigger','乐观 trigger'),('mid','中性 mid'),('close','悲观 close')]:
        v = R['sens'][k]
        h += f'<tr><td class="l"><b>{lab}</b></td><td class="{cls(v["avg"])}"><b>{sg(v["avg"])}</b></td><td>{v["win"]:.1f}%</td><td class="l">{desc[k]}</td></tr>'
    h += '</table>'
    return h

def seg_table():
    h = '<table><tr><th>区间</th><th>样本</th><th>最优方案</th><th>均收益</th><th>竞价卖(对照)</th></tr>'
    for tag in ['前半段','后半段']:
        x = R['seg'][tag]
        best = x['strategies'][0]
        op = next((s for s in x['strategies'] if s['name']=='竞价卖(开盘)'), None)
        h += f'<tr><td class="l">{tag} {x["range"][0]}~{x["range"][1]}</td><td>{x["n"]}</td><td class="l">{best["name"]}</td><td class="{cls(best["avg"])}"><b>{sg(best["avg"])}</b></td><td class="{cls(op["avg"]) if op else ""}">{sg(op["avg"]) if op else "-"}</td></tr>'
    h += '</table>'
    return h

def lian_table():
    L = R['lian']
    h = '<table><tr><th>子样本</th><th>笔数</th><th>开盘均收益</th><th>博弈连板均收益</th><th>胜率</th></tr>'
    for lab in ['高开≥6%·封板','高开≥6%·未封','全样本·封板']:
        v = L[lab]
        h += f'<tr><td class="l">{lab}</td><td>{v["n"]}</td><td class="{cls(v["open_avg"])}">{sg(v["open_avg"])}</td><td class="{cls(v["avg"])}"><b>{sg(v["avg"])}</b></td><td>{v["win"]:.0f}%</td></tr>'
    h += '</table>'
    return h

def hi_dist_table():
    h = '<table><tr><th>时点</th>' + ''.join(f'<th>{t}</th>' for t in TIMES[:8]) + '</tr>'
    h += '<tr><td class="l">日内高点出现笔数</td>' + ''.join(f'<td>{R["high_dist"][i]["hi"]}</td>' for i in range(8)) + '</tr></table>'
    return h

curve_all_pairs = [(c['t'], c['avg']) for c in R['curve_all']]
curve_bk_pairs = {b: [(c['t'], c['avg']) for c in R['curve_bucket'][b]] for b in BK}
colors = {'低开':'#64748b','平开':'#e3b13f','2-4%':'#38bdf8','4-6%':'#a78bfa','>=6%':'#f85149'}

CSS = '''
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:#0d1117;color:#e6edf3;line-height:1.7;padding:0 0 60px}
.wrap{max-width:820px;margin:0 auto;padding:0 20px}
h1{font-size:24px;margin:32px 0 6px;color:#f0f6fc}
.sub{color:#8b949e;font-size:13px;margin-bottom:24px}
h2{font-size:18px;margin:34px 0 12px;padding-left:11px;border-left:4px solid #2f81f7;color:#f0f6fc}
h3{font-size:14px;margin:20px 0 8px;color:#c9d1d9}
p{font-size:13.5px;color:#c9d1d9;margin:10px 0}
.up{color:#f85149}.down{color:#3fb950}
table{border-collapse:collapse;width:100%;margin:12px 0;font-size:12px}
th,td{border:1px solid #30363d;padding:7px 9px;text-align:center}
th{background:#161b22;color:#8b949e;font-weight:600;font-size:11px}
td.l,th:first-child{text-align:left}
td b{font-weight:700}small{color:#8b949e;font-size:10px}
.box{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:14px 18px;margin:14px 0}
.key{background:linear-gradient(135deg,rgba(47,129,247,.14),rgba(63,185,80,.06));border:1px solid rgba(47,129,247,.4)}
.warn{background:rgba(227,179,65,.08);border:1px solid rgba(227,179,65,.35)}
.box b{color:#f0f6fc}
.chart{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:12px;margin:14px 0}
.chart-t{font-size:13px;color:#c9d1d9;margin-bottom:6px;font-weight:600}
.legend{text-align:center;font-size:11px;margin-top:6px;color:#8b949e}
ul{margin:8px 0 8px 20px;font-size:13.5px;color:#c9d1d9}li{margin:5px 0}
.foot{color:#8b949e;font-size:11px;margin-top:40px;padding-top:16px;border-top:1px solid #30363d}
.tag{display:inline-block;padding:2px 8px;border-radius:10px;background:rgba(47,129,247,.15);color:#58a6ff;font-size:11px;margin-right:6px}
'''

h = f'''<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>前两只首板 T+1 分时交易收益率研究</title><style>{CSS}</style></head><body><div class="wrap">
<h1>前两只首板 · 次日分时交易收益率研究</h1>
<div class="sub">样本 {META['n']} 笔 · {META['days']} 个交易日 · {META['date_range'][0]}~{META['date_range'][1]} · 15分钟分时路径 · 生成 2026-12-13</div>

<div class="box key">
<b>核心结论</b>
<p>对每日首封最早的<strong>前两只首板</strong>，在 T 日涨停价买入、T+1 日卖出的 69 笔样本上，从分时角度系统回测 11 种交易方案：</p>
<ul>
<li><strong>全天最优：移动止盈回落 0.5%</strong>（中性执行）均收益 <span class="up"><b>+2.02%</b></span>、胜率 59.4%，优于竞价卖 +1.70%，远优于收盘卖 -0.28%。</li>
<li><strong>利润在早盘</strong>：{R['hi_early_pct']:.0f}% 的日内高点在 10:45 前出现（其中 67% 就在 9:45 第一根）；此后收益单边衰减，午后转负。</li>
<li><strong>博弈连板是高风险博弈</strong>：封板的 17 笔拿到 +9.2%（100% 胜率），但未封板的大幅拖累，全样本博弈连板仅 -0.27%——事前无法预知能否封板，这是"博弈"二字的代价。</li>
<li><strong>执行价假设决定成败</strong>：移动止盈在乐观/中性/悲观假设下收益 +3.93% / +2.02% / +0.11%，差异近 4 个点——15分钟粒度下"能否精准卖在触发价"是最大不确定性。</li>
</ul>
</div>

<h2>一、数据与口径</h2>
<div class="box">
<p><span class="tag">样本</span>每日首封最早的 rank1/rank2 首板共 {META['n']} 笔，覆盖 {META['days']} 个交易日（26 天取到两只、17 天仅一只）。</p>
<p><span class="tag">分时</span>新浪 15 分钟 K 线，每日 16 根（9:45~15:00）。经校验，首根开盘价与日线开盘收益、末根收盘与日线收盘收益完全吻合。</p>
<p><span class="tag">买价</span>T 日涨停收盘价；所有收益均为相对该买价的百分比。封板判定：某 15 分钟收盘价 ≥ 涨停幅度×98%，与 is_lian 标记高度吻合。</p>
<p class="down"><strong>数据边界：</strong>1 分钟线仅保留约 5 个交易日、5 分钟线约 1 个月，均无法回溯三个月。因此"15 分钟上均线 / 破均线 2 分钟"这类盘中时序规则无法精确验证，本报告聚焦可用 15 分钟数据可靠回测的方案。</p>
</div>

<h2>二、分时段收益如何演化</h2>
<p>把每笔 T+1 的持仓收益按 15 分钟节点对齐后取均值，看出一条清晰的"早高晚低"曲线：</p>
{svg_curve([('全样本', curve_all_pairs, '#58a6ff')], '全样本 · T+1 日内持仓收益演化（相对涨停买价）')}
{curve_table()}
<p>开盘第一根（9:45）平均 +0.49% 为全天最高，随后震荡下行，14:15 后转负、尾盘 -0.28%。<strong>持有越久，期望收益越低</strong>——这条曲线本身就否定了"拿到收盘"的做法。</p>

<h3>分档看：高开越高，早盘兑现后回落越深</h3>
{svg_curve([(b, curve_bk_pairs[b], colors[b]) for b in BK], '各开盘档位 · T+1 日内收益演化')}

<h3>日内高低点分布</h3>
{hi_dist_table()}
<p>69 笔中 46 笔（67%）的最高点就出现在 9:45 这一根，10:45 前累计 {R['hi_early_pct']:.0f}%。这与"首板次日情绪高开后快速兑现"的直觉一致。</p>

<h3>各档日内波动特征</h3>
<table><tr><th>档位</th><th>笔数</th><th>开盘</th><th>日内高</th><th>日内低</th><th>收盘</th><th>高点回落</th></tr>
{''.join(f'<tr><td class="l"><b>{b}</b></td><td>{v["n"]}</td><td class="{cls(v["open"])}">{sg(v["open"])}</td><td class="{cls(v["high"])}">{sg(v["high"])}</td><td class="{cls(v["low"])}">{sg(v["low"])}</td><td class="{cls(v["close"])}">{sg(v["close"])}</td><td class="down">-{v["fall"]:.2f}pt</td></tr>' for b,v in R['vola'].items())}
</table>
<p>每一档从日内高点到收盘平均回吐 4.6~6.8 个百分点。<strong>不卖，就是把已经到手的浮盈还回去。</strong></p>

<h2>三、11 种交易方案收益率排名（全样本）</h2>
{rank_table()}
<p>移动止盈回落 0.5%（中性）以 +2.02% 居首，竞价卖 +1.70% 紧随其后，二者明显优于所有固定时点卖出和收盘卖出。固定时点里越早越好（9:45 +0.49% > 10:30 +0.32% > 收盘 -0.28%）。</p>

<h2>四、分档最优交易方案</h2>
{matrix_table()}
<div class="box">
<p><b>分档结论：</b></p>
<ul>
<li><strong>低开 &lt;0</strong>：全档亏损，移动止盈 -2.22% / 竞价卖 -2.57% 相对损失最小——本质是尽快止损，时段选择已无意义。</li>
<li><strong>平开 0~2% / 高开 2~6%</strong>：移动止盈回落 0.5% 明显最优（+1.37% / +5.78% / +5.66%），既吃到早盘冲高、又能在回落时锁定。</li>
<li><strong>高开 ≥6%</strong>：竞价卖 +8.82% 最优，移动止盈 +7.06% 次之——高开溢价已在开盘价充分兑现，开盘落袋比博分时更划算。</li>
</ul>
</div>

<h2>五、博弈连板专项验证</h2>
<p>把"封板持有、炸板/尾盘未封竞价出"作为独立方案回测，结果印证了它的博弈属性：</p>
{lian_table()}
<p>全样本 17 笔封板，博弈持有全部拿到涨停（+9.2%、100% 胜率）；但其余 52 笔未封板，竞价出多为亏损，把整体拉到 -0.27%。高开 ≥6% 的 12 笔中 8 笔封板 +8.73%、4 笔未封 -4.45%——<strong>能否封板事前无法分辨，这就是"博弈连板"必须控制仓位的原因</strong>。它更适合叠加"秒板/早盘首封 + 大盘站上 20 日线 + 板块联动"等前置条件来提高胜率，而非无条件使用。</p>

<h2>六、执行价敏感性（最关键的不确定性）</h2>
{sens_table()}
<p>同一套"回落 0.5%"规则，仅因成交价假设不同，收益从 +3.93% 到 +0.11%。15 分钟 K 线内部价格路径未知，峰值回落后能否精准成交在触发价无法确认。<strong>实盘建议以中性假设（+2.02%）为期望基准</strong>，不要按乐观值线性外推。</p>

<h2>七、稳健性检验（前后半段）</h2>
{seg_table()}
<p>前半段（{R['seg']['前半段']['range'][0]}~{R['seg']['前半段']['range'][1]}）移动止盈 0.5% +2.72% 居首；后半段（{R['seg']['后半段']['range'][0]}~{R['seg']['后半段']['range'][1]}）+1.34% 仍居首、略高于竞价卖 +1.14%。策略在两个时段都有效，但收益有衰减，需警惕样本外进一步退化。</p>

<h2>八、最终推荐交易方案</h2>
<div class="box key">
<p><b>按开盘档位分治（T 日涨停价买入，T+1 执行）：</b></p>
<ul>
<li><strong>低开 &lt;0</strong>：竞价卖出，止损优先（该档期望 -2.5%，越早出越少亏）。</li>
<li><strong>平开 0~2% / 高开 2~6%</strong>：移动止盈，跟踪日内峰值、回落 0.5% 即卖出；未触发回落到尾盘 14:45 竞价出。</li>
<li><strong>高开 ≥6%</strong>：竞价卖出落袋（+8.82% 已接近日内高点 +9.77%）；若坚持博连板，务必叠加秒板/早盘首封 + 大盘站上 20 日线 + 板块联动，且控制仓位、炸板即走。</li>
<li><strong>通用铁律</strong>：不持有到收盘。全天收益曲线证明，除封板股外，持有到收盘期望为负。</li>
</ul>
</div>
<p class="foot">本报告为技术研究，所有结论基于 {META['n']} 笔历史样本与 15 分钟分时数据，存在样本局限与执行价不确定性，不构成投资建议。市场有风险，决策需谨慎。<br>
配套明细：`分时交易收益率_前两只首板_明细.xlsx`（逐笔 11 方案收益 + 分档矩阵 + 策略排名）。</p>
</div></body></html>'''

html_path = os.path.join(ROOT, '分时交易收益率_前两只首板研究.html')
with open(html_path, 'w', encoding='utf-8') as f:
    f.write(h)
print('[OK] HTML:', html_path, os.path.getsize(html_path), 'bytes')

# ---------- Excel ----------
wb = Workbook()
hdr_fill = PatternFill('solid', fgColor='1F3864')
hdr_font = Font(color='FFFFFF', bold=True, size=10)
up_f = Font(color='C00000'); dn_f = Font(color='008000')
thin = Side(style='thin', color='D9D9D9')
bd = Border(left=thin, right=thin, top=thin, bottom=thin)

def sheet(ws, headers, rows, num_cols=()):
    ws.append(headers)
    for c in ws[1]:
        c.fill = hdr_fill; c.font = hdr_font; c.alignment = Alignment(horizontal='center', vertical='center'); c.border = bd
    for r in rows:
        ws.append(r)
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.border = bd; c.alignment = Alignment(horizontal='center', vertical='center')
            if c.column in num_cols and isinstance(c.value, (int, float)):
                c.font = up_f if c.value > 0 else (dn_f if c.value < 0 else Font())
    ws.freeze_panes = 'A2'

# sheet1 逐笔明细
sn = R['strategy_names']
ws1 = wb.active; ws1.title = '逐笔明细'
heads = ['代码','名称','买入日','T+1日','排名','首封时段','档位','开盘','日内高','日内低','收盘','高点时点','封板','开盘收益','移动止盈0.5%(中性)','博弈连板'] + sn
rows1 = []
for d in R['detail']:
    rows1.append([d['code'],d['name'],d['date'],d['t1'],d['rank'],d['slot'],d['bucket'],
                  d['open'],d['high'],d['low'],d['close'],d['high_time'],d['sealed'],
                  d['open'], d['移动止盈回落0.5%'], d['博弈连板(封板持有)']] + [d[n] for n in sn])
sheet(ws1, heads, rows1, num_cols=tuple(range(8,12))+tuple(range(14,len(heads)+1)))

# sheet2 策略排名
ws2 = wb.create_sheet('策略排名')
rows2 = [[i,r['name'],r['avg'],r['win'],r['med'],r['total'],r['n']] for i,r in enumerate(R['rank_all'],1)]
sheet(ws2, ['排名','交易方案','均收益','胜率','中位数','累计','笔数'], rows2, num_cols=(3,4,5,6))

# sheet3 分档矩阵
ws3 = wb.create_sheet('分档矩阵')
keep = sn
rows3 = []
for b in BK:
    d = {r['name']:r for r in R['matrix'][b]}
    rows3.append([b, R['matrix'][b][0]['n']] + [d[n]['avg'] if n in d else None for n in keep])
sheet(ws3, ['档位','笔数']+keep, rows3, num_cols=tuple(range(3,len(keep)+3)))

# sheet4 分时段曲线
ws4 = wb.create_sheet('分时段收益')
rows4 = [[R['curve_all'][i]['t'], R['curve_all'][i]['avg'], R['curve_all'][i]['win']] + [R['curve_bucket'][b][i]['avg'] for b in BK] for i in range(len(TIMES))]
sheet(ws4, ['时点','全样本收益','全样本胜率']+BK, rows4, num_cols=(2,3,4,5,6,7,8))

# sheet5 说明
ws5 = wb.create_sheet('研究说明')
notes = [
    ['研究主题','前两只首板 T+1 分时交易收益率研究'],
    ['样本',f"{META['n']}笔 / {META['days']}交易日 / {META['date_range'][0]}~{META['date_range'][1]}"],
    ['数据源','新浪15分钟K线, 16根/日(9:45~15:00)'],
    ['买价基准','T日涨停收盘价; 收益为相对买价百分比'],
    ['封板判定','某15分钟收盘≥涨停幅度×98%'],
    ['移动止盈','峰值回落0.5%卖出; 中性执行=触发价与该bar收盘均值'],
    ['博弈连板','封板持有; 炸板那根收盘卖; 尾盘14:45未封竞价出'],
    ['核心结论1','移动止盈0.5%(中性)+2.02%最优; 竞价卖+1.70%; 收盘卖-0.28%'],
    ['核心结论2',f"{R['hi_early_pct']:.0f}%日内高点在10:45前; 持有越久期望越低"],
    ['核心结论3','博弈连板: 封板17笔+9.2%(100%胜率)但整体仅-0.27%'],
    ['核心结论4','执行价敏感性: 乐观+3.93%/中性+2.02%/悲观+0.11%'],
    ['推荐策略','低开竞价卖; 平开~6%移动止盈0.5%; ≥6%竞价卖(博连板需叠加条件)'],
    ['数据限制','1分钟仅约5日/5分钟约1月, 无法回溯三月; 盘中时序规则无法精确验证'],
    ['免责声明','技术研究, 不构成投资建议'],
]
sheet(ws5, ['项目','内容'], notes)

xlsx_path = os.path.join(ROOT, '分时交易收益率_前两只首板_明细.xlsx')
wb.save(xlsx_path)
print('[OK] Excel:', xlsx_path, os.path.getsize(xlsx_path), 'bytes')
print('sheets:', wb.sheetnames)
