# -*- coding: utf-8 -*-
"""渲染「秒板炸板风险研究」HTML报告。"""
import json, os
BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(BASE, '..')
C = json.load(open(os.path.join(BASE, 'seal_break_enriched.json'), encoding='utf-8'))
S = json.load(open(os.path.join(BASE, 'seal_break_cases.json'), encoding='utf-8'))
ST = json.load(open(os.path.join(BASE, 'seal_break_stat.json'), encoding='utf-8'))
PATHS = {c['code'] + '_' + c['date']: c['path'] for c in S}
N = len(C)

def pct(n): return f'{n/N*100:.0f}%'

# ---------- 明细表 ----------
rows = []
for c in C:
    g = c['gene']; m = c['market']
    ft = c['firstTouch']
    open_chg = (c['open'] - c['prevClose']) / c['prevClose'] * 100
    fall = c['fallFromLimit']
    fcls = 'up' if fall >= 5 else ''
    lian = g.get('lian', 1)
    ltag = f'<b class="up">{lian}板</b>' if lian >= 2 else '首板'
    mkt = f"<span class='{'up' if m.get('chg',0)<0 else ''}'>{m.get('chg',0):+.2f}%</span>"
    rows.append(
        f"<tr><td>{c['date'][4:6]}/{c['date'][6:]}</td><td class='l'>{c['name']} <small>{c['code']}</small></td>"
        f"<td>{ft}</td><td>{open_chg:+.1f}%</td><td>{ltag}</td>"
        f"<td>{g.get('up20',0)}</td><td>{g.get('pos60',0):.0f}%</td><td>{g.get('bias20',0):+.0f}%</td>"
        f"<td>{mkt}</td><td class='{fcls}'>-{fall:.1f}%</td></tr>"
    )
detail_table = '\n'.join(rows)

# ---------- 分类统计 ----------
def bar(label, n, total=N, color='#2f81f7'):
    w = n / total * 100
    return (f"<tr><td class='l'>{label}</td><td>{n}/{total}</td><td>{pct(n)}</td>"
            f"<td><div style='background:#21262d;border-radius:4px;height:12px;width:100%'>"
            f"<div style='background:{color};height:12px;border-radius:4px;width:{w:.0f}%'></div></div></td></tr>")

stat_rows = '\n'.join([
    bar('09:35 开盘即秒板', ST['first935']),
    bar('20日内涨停≥3次（涨停基因活跃）', ST['up20_ge3'], color='#d29922'),
    bar('20日内涨停≥5次（高度活跃）', ST['up20_ge5'], color='#d29922'),
    bar('连板股（≥2板）', ST['lian_ge2'], color='#f85149'),
    bar('60日分位≥70%（高位）', ST['pos60_ge70'], color='#f85149'),
    bar('20日乖离≥15%（远离均线）', ST['bias_ge15'], color='#f85149'),
    bar('大盘当日下跌', ST['market_down'], color='#3fb950'),
    bar('大盘跌破20日线', ST['market_break20'], color='#3fb950'),
    bar('炸板回落≥5%', ST['fall_ge5'], color='#f85149'),
])

# ---------- 分时回落曲线（归一化：涨停价=0，开盘起点，展示首触后回落）----------
def sparkline(path, zt, pc):
    pts = path[:12]
    xs = []
    for p in pts:
        xs.append(p['p'])
    if not xs: return ''
    hi = max(xs + [zt]); lo = min(xs)
    rng = hi - lo if hi > lo else 1
    W, H = 120, 36
    coords = []
    for i, v in enumerate(xs):
        x = i / max(1, len(xs)-1) * W
        y = H - (v - lo) / rng * H
        coords.append(f'{x:.0f},{y:.0f}')
    # 涨停价线
    zy = H - (zt - lo) / rng * H
    return (f"<svg width='{W}' height='{H}' viewBox='0 0 {W} {H}'>"
            f"<line x1='0' y1='{zy:.0f}' x2='{W}' y2='{zy:.0f}' stroke='#f85149' stroke-width='1' stroke-dasharray='2,2' opacity='.5'/>"
            f"<polyline points='{' '.join(coords)}' fill='none' stroke='#58a6ff' stroke-width='1.5'/></svg>")

spark_rows = []
for c in sorted(C, key=lambda x: -x['fallFromLimit'])[:8]:
    path = PATHS.get(c['code'] + '_' + c['date'], [])
    sp = sparkline(path, c['limitPrice'], c['prevClose'])
    spark_rows.append(f"<tr><td class='l'>{c['date'][4:6]}/{c['date'][6:]} {c['name']}</td>"
                      f"<td>{sp}</td><td class='up'>-{c['fallFromLimit']:.1f}%</td>"
                      f"<td>{c['firstTouch']}</td></tr>")
spark_table = '\n'.join(spark_rows)

# ---------- 同日联动 ----------
from collections import Counter
byday = Counter(c['date'] for c in C)
multi = [(d,n) for d,n in sorted(byday.items()) if n>=2]
link_rows = []
for d,n in multi:
    names = '、'.join(c['name'] for c in C if c['date']==d)
    m = next(c['market'] for c in C if c['date']==d)
    link_rows.append(f"<tr><td>{d[4:6]}/{d[6:]}</td><td class='l'>{names}</td><td>{n}</td>"
                     f"<td>{m.get('chg',0):+.2f}%</td></tr>")
link_table = '\n'.join(link_rows)

html = f'''<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>月股池 · 秒板炸板风险研究</title><style>
*{{margin:0;padding:0;box-sizing:border-box}}
body{{font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:#0d1117;color:#e6edf3;line-height:1.7;padding:0 0 60px}}
.wrap{{max-width:880px;margin:0 auto;padding:0 20px}}
h1{{font-size:24px;margin:32px 0 6px;color:#f0f6fc}}
.sub{{color:#8b949e;font-size:13px;margin-bottom:24px}}
h2{{font-size:18px;margin:34px 0 12px;padding-left:11px;border-left:4px solid #2f81f7;color:#f0f6fc}}
h3{{font-size:14px;margin:20px 0 8px;color:#c9d1d9}}
p{{font-size:13.5px;color:#c9d1d9;margin:10px 0}}
.up{{color:#f85149}}.down{{color:#3fb950}}.blue{{color:#58a6ff}}
table{{border-collapse:collapse;width:100%;margin:12px 0;font-size:12px}}
th,td{{border:1px solid #30363d;padding:6px 8px;text-align:center}}
th{{background:#161b22;color:#8b949e;font-weight:600;font-size:11px}}
td.l,th:first-child{{text-align:left}}
td b{{font-weight:700}}small{{color:#8b949e;font-size:10px}}
.box{{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:14px 18px;margin:14px 0}}
.key{{background:linear-gradient(135deg,rgba(47,129,247,.14),rgba(63,185,80,.06));border:1px solid rgba(47,129,247,.4)}}
.warn{{background:rgba(227,179,65,.08);border:1px solid rgba(227,179,65,.35)}}
.danger{{background:rgba(248,81,73,.08);border:1px solid rgba(248,81,73,.35)}}
.box b{{color:#f0f6fc}}
ul{{margin:8px 0 8px 20px;font-size:13.5px;color:#c9d1d9}}li{{margin:5px 0}}
.foot{{color:#8b949e;font-size:11px;margin-top:40px;padding-top:16px;border-top:1px solid #30363d}}
.tag{{display:inline-block;padding:2px 8px;border-radius:10px;background:rgba(47,129,247,.15);color:#58a6ff;font-size:11px;margin-right:6px}}
.grid{{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:14px 0}}
.card{{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:14px;text-align:center}}
.card .num{{font-size:26px;font-weight:700;color:#58a6ff}}
.card .num.red{{color:#f85149}}.card .num.yel{{color:#d29922}}
.card .lbl{{font-size:11px;color:#8b949e;margin-top:4px}}
.rule{{background:#161b22;border-left:3px solid #3fb950;padding:10px 14px;margin:10px 0;font-size:13px;color:#c9d1d9}}
</style></head><body><div class="wrap">

<h1>月股池 · 早盘秒板炸板风险研究</h1>
<div class="sub">样本窗口 2026-11-19 ~ 12-18（22个交易日）· 股池125只 · 5分钟分时识别 · 共 {N} 例「10点前秒板→尾盘炸板」 · 生成 2026-12-19</div>

<div class="box key">
<b>核心结论</b>
<p>近一个月股池出现 <strong>{N} 例</strong>早盘10点前触及涨停、尾盘却炸板回落的情况，平均从涨停价回落 <strong class='up'>{ST['fall_avg']}%</strong>，63% 回落超5%。这类「秒板诱多」不是强势信号，而是<strong>资金借早盘脉冲出货</strong>的典型形态，打板追入当日即大面。</p>
<p>三个可实时判定的高危组合：<strong>① 连板股高位秒板（连板+分位≥70%）</strong>、<strong>② 涨停基因过强+高乖离（20日涨停≥5次且乖离≥15%）</strong>、<strong>③ 大盘弱势日的开盘秒板（大盘下跌/破20日线）</strong>。命中任一组合，秒板炸板概率显著上升。</p>
</div>

<div class="grid">
<div class="card"><div class="num">{ST['first935']}/{N}</div><div class="lbl">09:35 开盘即秒板（{pct(ST['first935'])}）</div></div>
<div class="card"><div class="num red">{ST['fall_avg']}%</div><div class="lbl">平均回落幅度</div></div>
<div class="card"><div class="num yel">{ST['lian_ge2']}/{N}</div><div class="lbl">连板股（{pct(ST['lian_ge2'])}）</div></div>
</div>

<h2>一、数据口径与识别方法</h2>
<div class="box">
<p>用新浪5分钟K线（覆盖22个交易日）逐股逐日扫描，按以下步骤识别炸板：</p>
<ul>
<li><strong>涨停价</strong> = 前收 ×(1+涨幅限制)，主板10%、创业/科创20%、ST 5%；</li>
<li><strong>秒板</strong> = 当日首次触及涨停价（容差0.5%）的时间 ≤ 10:00；</li>
<li><strong>炸板</strong> = 盘中触及涨停价，但收盘价低于涨停价1.5%以上（打开未封回）；</li>
<li>前收取自日线序列上一交易日收盘，已用德生科技12/15（前收6.49→涨停7.14→收6.57）验证算法正确。</li>
</ul>
<p class='down'>口径说明：5分钟线的09:35第一根同时包含「一字/高开冲板未封住」与「早盘封板后打开」两种情形，二者都属于秒板诱多风险，规避逻辑一致。若需精确到秒级首封时刻，需1分钟线（仅覆盖近5日）。</p>
</div>

<h2>二、{N} 例秒板炸板明细</h2>
<table><thead><tr><th>日期</th><th>个股</th><th>首触</th><th>开盘</th><th>身位</th><th>20日涨停</th><th>分位</th><th>乖离</th><th>大盘</th><th>回落</th></tr></thead>
<tbody>{detail_table}</tbody></table>
<small>注：开盘=开盘涨幅；身位=当日连板数；20日涨停=近20交易日涨停次数（涨停基因）；分位=60日价格分位；乖离=距20日均线偏离；回落=收盘较涨停价回撤。</small>

<h2>三、三维归因分析</h2>

<h3>1. 个股涨停基因（最强因子）</h3>
<p><span class='tag'>连板</span>连板股占比 {pct(ST['lian_ge2'])}，其中3板以上 {pct(ST['lian_ge3'])}。<strong>连板越高、越容易秒板诱多</strong>——因为高位连板股早盘秒板多为「一致性高潮后的兑现」，封单看似强，实则获利盘集中，一有风吹草动即炸板。典型案例：中嘉博创12/01、12/02连续两日3板秒板均炸，回落6%、6.7%。</p>
<p><span class='tag'>涨停基因</span>20日内涨停≥3次占 {pct(ST['up20_ge3'])}，≥5次占 {pct(ST['up20_ge5'])}。涨停基因过强（反复涨停）说明该股处于<strong>情绪票高频博弈期</strong>，筹码松动，秒板质量差。</p>
<p><span class='tag'>位置</span>60日分位≥70%（高位）占 {pct(ST['pos60_ge70'])}，20日乖离≥15%占 {pct(ST['bias_ge15'])}。乖离最大的中嘉博创达+41%（两日），信雅达+25%——<strong>远离均线的秒板是空中楼阁</strong>，回落幅度也最深（信雅达-11.4%）。</p>

<h3>2. 板块联动</h3>
<p>19例中 <strong>{len(multi)} 个交易日出现2例以上同日炸板</strong>（见下表），说明秒板炸板具有<strong>板块/情绪聚集性</strong>——当某题材早盘集体秒板，往往是板块脉冲而非基本面驱动，容易同步炸板。11/24（豪尔赛、泰晶科技、利欧股份）、12/14（信雅达、竞业达、亚玛顿）都是三例同日。</p>
<table><thead><tr><th>日期</th><th>同日炸板个股</th><th>例数</th><th>大盘</th></tr></thead><tbody>{link_table}</tbody></table>
<div class="box warn"><b>开盘啦板块数据说明</b><p>开盘啦涨停原因榜（GetPlateInfo_w38）仅提供当日题材板块榜、无法回溯历史某日，因此19例的历史题材无法精确匹配。APP 已接入开盘啦当日涨停原因榜用于<strong>实时</strong>异动板块监控（见第五节），实盘可用板块共振做秒板质量过滤。</p></div>

<h3>3. 大盘环境</h3>
<p>大盘当日下跌占 {pct(ST['market_down'])}（7/19），破20日线占 {pct(ST['market_break20'])}（4/19）。虽多数案例发生在平稳/上涨日（大盘并非唯一决定因素），但<strong>弱势日的秒板炸板回落更深</strong>：11/20毅昌科技（大盘-1.22%、破20日线）高开秒板后暴跌，回落17.99%为样本之最。大盘弱势时，秒板缺乏承接资金，炸板后无反抽。</p>

<h2>四、分时回落形态（首触涨停后）</h2>
<p>下图为回落最深的8例分时路径（蓝线=价格，红虚线=涨停价）。可见秒板炸板有两种典型路径：<strong>① 开盘冲板即回落</strong>（毅昌、信雅达）——最凶险，开盘价即最高点；<strong>② 早盘封板后渐进阴跌</strong>（德生、利欧）——全天缓慢出货，尾盘加速。</p>
<table><thead><tr><th>个股</th><th>分时路径（首12个5分钟）</th><th>回落</th><th>首触</th></tr></thead><tbody>{spark_table}</tbody></table>

<h2>五、规避风险措施（可落地）</h2>
<div class="box danger">
<b>核心原则：秒板不追，等回封确认。</b>
<p>秒板炸板本质是「一致性高潮+获利兑现」，早盘第一次触板时买点最差。宁可等炸板后回封（二次封板）再介入，也不接第一次秒板——这与APP v25/v26 已落地的「高风险秒板拦截买入提醒」逻辑一致。</p>
</div>

<h3>措施1：秒板风险评分（已落地 v26）</h3>
<p>触板瞬间用4因子评分：高开≥4%（+35）、开盘10分钟内秒板（+30）、开盘距涨停≤3%（+15）、60日分位≥70%（+20）。≥60分判高风险，<strong>自动拦截买入提醒、只保留风险提示</strong>。本次研究建议新增两个因子：</p>
<div class="rule">新增因子A：<b>连板≥2板</b> +15分（本次42%样本为连板股）——高位连板秒板风险加倍</div>
<div class="rule">新增因子B：<b>20日乖离≥15%</b> +20分（远离均线秒板回落最深）——透支型秒板直接判高危</div>

<h3>措施2：大盘弱势一票否决</h3>
<div class="rule">大盘当日下跌 或 跌破20日线时，秒板风险等级强制上调一级；高位股（分位≥70%）在弱势日秒板直接判高风险、禁止买入提醒。</div>

<h3>措施3：板块情绪过滤（开盘啦异动板块）</h3>
<div class="rule">当某板块早盘出现多只个股同步秒板（≥3只），判定为「板块脉冲高潮」，对该板块所有秒板股降级处理——集体秒板往往是板块见顶信号，而非共振买入点。</div>
<p>APP 已接入开盘啦涨停原因榜用于异动板块监控；建议把「板块内秒板家数」作为实时情绪温度计，达到阈值时对板块内个股的买入提醒做抑制。</p>

<h3>措施4：分时买点纪律</h3>
<ul>
<li>首次秒板不追，观察封单是否持续（封单快速减少=出货）；</li>
<li>炸板后回封（二次封板）且封单更坚决，才是相对安全的打板点；</li>
<li>开盘涨幅≥7%的秒板（高开透支）一律不追——开盘已透支打板空间；</li>
<li>尾盘（14:30后）触及涨停的板，封板质量差、次日溢价低，谨慎。</li>
</ul>

<div class="box key">
<b>一句话总结</b>
<p>秒板炸板 = 高位/连板/高乖离个股，在缺乏板块健康共振时，借早盘脉冲出货。<strong>规避的核心是「打回封不打秒板、看封单不看涨幅、弱势高位一票否决」</strong>，并把连板身位与乖离纳入 v26 风险评分。</p>
</div>

<div class="foot">数据来源：新浪财经5分钟/日线K线、上证指数日线；开盘啦涨停原因榜（当日）。分析仅供研究参考，不构成投资建议。市场有风险，决策需谨慎。</div>
</div></body></html>'''

out = os.path.join(ROOT, '月股池_秒板炸板风险研究.html')
open(out, 'w', encoding='utf-8').write(html)
print('报告已生成:', out, len(html), '字节')
