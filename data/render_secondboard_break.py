# -*- coding: utf-8 -*-
"""渲染「10点前秒板炸板 分钟线复盘」HTML报告"""
import json, os

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
d = json.load(open(os.path.join(BASE,'secondboard_break_analysis.json'),encoding='utf-8'))
S = d['samples']; br=[s for s in S if s['isBreak']]; se=[s for s in S if not s['isBreak']]

def cls(v,pos_good=True):
    if v is None: return ''
    if pos_good: return 'up' if v>0 else ('down' if v<0 else '')
    return 'down' if v>0 else ('up' if v<0 else '')

def fmt(v,suf='',digits=2):
    if v is None: return '—'
    return f'{v:.{digits}f}{suf}'

# 风险分布计数
n_high=sum(1 for s in br if s['riskScore']>=60)
n_mid=sum(1 for s in br if 40<=s['riskScore']<60)
n_low=sum(1 for s in br if s['riskScore']<40)

# 对比表
cmp_rows=''
for c in d['compare']:
    b=c['break']; g=c['seal']; diff=round(b-g,2)
    cmp_rows+=f'<tr><td class="l">{c["label"]}</td><td class="up">{b}</td><td class="down">{g}</td><td>{diff:+}</td></tr>'

# 首因分布
reason_items=''.join(f'<span class="tag">{k} ×{v}</span>' for k,v in d['reason_dist'].items())

# 炸板案例卡片
cards=''
for s in br:
    rp=s['replay'] or {}
    sc=s['riskScore']; lv=s['riskLevel']
    lvcls='high' if lv=='高危' else ('mid' if lv=='中等' else 'low')
    # 时间线
    tl=''
    for t in rp.get('timeline',[])[:8]:
        seal='封' if t['seal'] else '开'
        sc2='seal' if t['seal'] else 'brk'
        tl+=f'<div class="tlbar {sc2}"><span class="tt">{t["t"]}</span><span class="tp">{t["c"]}</span><span class="ts">{seal}</span><span class="ta">{int(t["amt"])}万</span></div>'
    # 原因
    reasons=''.join(f'<li><b>{r["tag"]}</b>：{r["desc"]}</li>' for r in s['reasons'][:4])
    m=s['market']; bd=s['board']; v=s['volume']; ps=s['position']
    cards+=f'''
<div class="case">
  <div class="casehead">
    <div class="casetitle"><b>{s['name']}</b> <span class="code">{s['code']}</span> <span class="date">{s['date']}</span></div>
    <div class="risk {lvcls}">{sc} <small>{lv}</small></div>
  </div>
  <div class="metrics">
    <div><span>首触/回落</span><b class="up">{s['core']['firstTouch']} / -{s['core']['fallFromLimit']}%</b></div>
    <div><span>收盘涨幅</span><b class="{cls(s['core']['chgClose'])}">{fmt(s['core']['chgClose'],'%')}</b></div>
    <div><span>守板</span><b>{rp.get('holdMin','—')}分 ({fmt(rp.get('holdRatio',0)*100,'%',0)})</b></div>
    <div><span>开板</span><b class="up">{s['riskFactors'][2]['v']}次</b></div>
    <div><span>首触量能</span><b>{fmt(rp.get('sealVolX'),'x',1)}</b></div>
    <div><span>回封</span><b>{rp.get('reseals','—')}次</b></div>
  </div>
  <div class="env">
    <span class="envtag">大盘 <b class="{cls(m['chg'])}">{fmt(m['chg'],'%')}</b> {'破20线' if not m['above20'] else '站上20线'}</span>
    <span class="envtag">板块 <b>{bd['name']}</b> 均涨<b class="{cls(bd['avgchg'])}">{fmt(bd['avgchg'],'%')}</b> 涨停<b class="up">{bd['zt']}</b>家</span>
    <span class="envtag">位置 分位<b>{ps['pos60']}%</b> 乖离<b class="{cls(ps['bias20'])}">{fmt(ps['bias20'],'%',1)}</b></span>
    <span class="envtag">量能 全天量比<b class="up">{fmt(v['dayVolRatio'],'x',1)}</b></span>
  </div>
  <div class="reasons"><ul>{reasons}</ul></div>
  <div class="timeline">{tl}</div>
</div>'''

html=f'''<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>月股池 · 10点前秒板炸板 分钟线复盘</title><style>
*{{margin:0;padding:0;box-sizing:border-box}}
body{{font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:#0d1117;color:#e6edf3;line-height:1.7;padding:0 0 60px}}
.wrap{{max-width:940px;margin:0 auto;padding:0 20px}}
h1{{font-size:25px;margin:32px 0 6px;color:#f0f6fc}}
.sub{{color:#8b949e;font-size:13px;margin-bottom:24px;line-height:1.6}}
h2{{font-size:18px;margin:36px 0 12px;padding-left:11px;border-left:4px solid #2f81f7;color:#f0f6fc}}
h3{{font-size:14px;margin:20px 0 8px;color:#c9d1d9}}
p{{font-size:13.5px;color:#c9d1d9;margin:10px 0}}
.up{{color:#f85149}}.down{{color:#3fb950}}.blue{{color:#58a6ff}}
table{{border-collapse:collapse;width:100%;margin:12px 0;font-size:12.5px}}
th,td{{border:1px solid #30363d;padding:7px 9px;text-align:center}}
th{{background:#161b22;color:#8b949e;font-weight:600;font-size:11px}}
td.l,th:first-child{{text-align:left}}
.box{{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:16px 20px;margin:14px 0}}
.key{{background:linear-gradient(135deg,rgba(47,129,247,.14),rgba(63,185,80,.06));border:1px solid rgba(47,129,247,.4)}}
.warn{{background:rgba(227,179,65,.08);border:1px solid rgba(227,179,65,.35)}}
.danger{{background:rgba(248,81,73,.08);border:1px solid rgba(248,81,73,.35)}}
.box b{{color:#f0f6fc}}
ul{{margin:8px 0 8px 20px;font-size:13.5px;color:#c9d1d9}}li{{margin:5px 0}}
.grid{{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:14px 0}}
.card{{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:14px;text-align:center}}
.card .num{{font-size:24px;font-weight:700;color:#58a6ff}}
.card .num.red{{color:#f85149}}.card .num.yel{{color:#d29922}}.card .num.grn{{color:#3fb950}}
.card .lbl{{font-size:11px;color:#8b949e;margin-top:4px}}
.tag{{display:inline-block;padding:3px 9px;border-radius:10px;background:rgba(47,129,247,.15);color:#58a6ff;font-size:11px;margin:3px 5px 3px 0}}
.case{{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:14px 16px;margin:12px 0}}
.casehead{{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #30363d;padding-bottom:8px;margin-bottom:10px}}
.casetitle{{font-size:15px}}.casetitle .code{{color:#8b949e;font-size:12px;margin-left:6px}}
.casetitle .date{{color:#8b949e;font-size:11px;margin-left:8px}}
.risk{{font-size:19px;font-weight:700;padding:3px 12px;border-radius:8px}}
.risk small{{font-size:11px;font-weight:400}}
.risk.high{{color:#f85149;background:rgba(248,81,73,.12)}}
.risk.mid{{color:#d29922;background:rgba(210,153,34,.12)}}
.risk.low{{color:#3fb950;background:rgba(63,185,80,.12)}}
.metrics{{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin:10px 0}}
.metrics>div{{text-align:center;background:#0d1117;border-radius:6px;padding:7px 4px}}
.metrics span{{display:block;font-size:10px;color:#8b949e}}
.metrics b{{font-size:12.5px;color:#e6edf3}}
.env{{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}}
.envtag{{font-size:11px;color:#8b949e;background:#0d1117;padding:4px 9px;border-radius:6px;border:1px solid #21262d}}
.envtag b{{color:#c9d1d9}}
.reasons ul{{margin:6px 0 8px 18px;font-size:12.5px}}
.reasons li{{margin:3px 0}}
.timeline{{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-top:8px}}
.tlbar{{display:flex;justify-content:space-between;font-size:10px;padding:4px 6px;border-radius:4px}}
.tlbar.seal{{background:rgba(248,81,73,.12);color:#f85149}}
.tlbar.brk{{background:rgba(63,185,80,.1);color:#3fb950}}
.tlbar .tt{{color:#8b949e}}.tlbar .ta{{color:#6e7681}}
.bar{{height:22px;border-radius:4px;display:inline-block;vertical-align:middle}}
.foot{{color:#8b949e;font-size:11px;margin-top:40px;padding-top:16px;border-top:1px solid #30363d}}
</style></head><body><div class="wrap">

<h1>月股池 · 10点前秒板炸板 分钟线复盘</h1>
<div class="sub">样本窗口 2026-11-20 ~ 12-21 · 股池125只 · 5分钟分时逐bar复盘 · 秒板55例（炸板19 / 封稳36）· 生成 2026-12-21<br>
<span class="down">数据口径：历史1分钟数据源不可用（东财全线连接重置、腾讯历史分钟返回501），5分钟为覆盖全部样本的最细可用粒度；今日12-21真实1分钟数据用于方法验证。</span></div>

<div class="box key">
<b>核心结论</b>
<p>近一月股池出现 <b>19 例</b>「10点前秒板 → 尾盘炸板」。这类形态不是强势信号，而是<strong>资金借早盘脉冲出货</strong>的典型诱多：秒板后平均仅守板 <b class="up">29分钟</b>（封稳组 216分钟），平均开板 <b class="up">1.7次</b>，收盘较涨停价回落 <b class="up">6%+</b>。</p>
<p>秒板炸板的第一驱动是<strong>承接力</strong>（守板占比），其次是<strong>板块联动缺失</strong>（14/19 板块0涨停）、<strong>个股高位</strong>（分位/乖离偏高）与<strong>全天放量滞涨</strong>（量比 4.3x vs 封稳 1.5x）。打板此类票，风险分平均高达 <b class="up">{d['stats']['risk_break']}</b>（封稳组仅 {d['stats']['risk_seal']}）。</p>
</div>

<div class="grid">
<div class="card"><div class="num red">{d['stats']['n_break']}</div><div class="lbl">秒板炸板样本</div></div>
<div class="card"><div class="num red">{n_high}</div><div class="lbl">高危风险分(≥60)</div></div>
<div class="card"><div class="num yel">{d['stats']['board_zero_zt']}/{d['stats']['n_break']}</div><div class="lbl">板块0涨停(无联动)</div></div>
<div class="card"><div class="num grn">{d['stats']['risk_seal']}</div><div class="lbl">封稳组风险分(对照)</div></div>
</div>

<h2>一、炸板 vs 封稳：分钟级因子对比</h2>
<div class="box">
<p>同为「10点前秒板」，炸板组与封稳组在各维度呈现系统性差异。守板时长与板块联动是最强区分因子：</p>
<table>
<tr><th>因子</th><th>炸板组(均值)</th><th>封稳组(均值)</th><th>差异</th></tr>
{cmp_rows}
</table>
<p class="down">解读：炸板组守板占比仅0.13、封稳组0.93；板块涨停家数 0.37 vs 2.0；全天量比 4.3x vs 1.5x —— 秒板后能否封住，取决于承接资金与板块氛围，而非首触瞬间是否放量。</p>
</div>

<h2>二、大盘环境与板块联动</h2>
<div class="grid">
<div class="card"><div class="num">{d['stats']['market_down']}/{d['stats']['n_break']}</div><div class="lbl">炸板日大盘下跌</div></div>
<div class="card"><div class="num">{d['stats']['market_below20']}/{d['stats']['n_break']}</div><div class="lbl">炸板日大盘破20线</div></div>
<div class="card"><div class="num red">{d['stats']['board_zero_zt']}/{d['stats']['n_break']}</div><div class="lbl">最关联板块0涨停</div></div>
<div class="card"><div class="num yel">{d['stats']['board_neg']}/{d['stats']['n_break']}</div><div class="lbl">板块平均涨幅为负</div></div>
</div>
<div class="box warn">
<p><b>板块联动是关键胜负手。</b> 19例炸板中14例发生在「最关联板块当日0家涨停」的孤军作战环境；封稳组板块平均有2家涨停、板块均涨+2.6%。打板前应先看板块：如果同题材没有跟风涨停、板块整体飘绿，秒板大概率是资金 solo 诱多，炸板风险陡增。</p>
<p>大盘环境虽非决定性（12/19炸板日大盘上涨），但大盘走弱/破20线时炸板幅度更深、次日亏钱效应更强。</p>
</div>

<h2>三、炸板首因分布</h2>
<div class="box">{reason_items}
<p style="margin-top:10px">归因基于分钟级复盘：守板时长（触板即砸/承接不足/守板偏弱）是主导因素，其次为巨量派发、板块无联动、大盘走弱、高位获利盘等。</p>
</div>

<h2>四、逐案例分钟级复盘（19例，按风险分降序）</h2>
<div class="sub">每例展示首触后8根5分钟bar的价格与封/开状态（<span class="up">红=封板</span> / <span class="down">绿=开板</span>），以及大盘、板块、位置、量能四维环境与炸板归因。</div>
{cards}

<h2>五、打板风险评判规则（可实时判定）</h2>
<div class="box danger">
<b>高危组合（命中即规避秒板追打）：</b>
<ul>
<li><b>承接真空</b>：首触bar后1~2根内即开板、守板占比&lt;0.15 —— 秒板诱多最典型形态，占炸板样本多数；</li>
<li><b>无板块联动</b>：最关联板块当日0家涨停 + 板块均涨&lt;0 —— 孤军作战，封单无接力；</li>
<li><b>高位放量</b>：60日分位≥80% 或 20日乖离≥15%，且全天量比≥2.5x —— 高位放量派发；</li>
<li><b>大盘弱势</b>：大盘破20日线或当日下跌，且板块无联动 —— 情绪冰点秒板多为出货。</li>
</ul>
<b>风险分权重</b>（0-100，越高越危险）：守板占比34 + 板块涨停18 + 开板次数14 + 板块均涨12 + 大盘10 + 乖离7 + 分位5。实测炸板组均值 {d['stats']['risk_break']}、封稳组 {d['stats']['risk_seal']}，区分度显著。
</div>

<div class="foot">
数据来源：月股池监控APP（pool_current 125只）· minute5_onemonth 5分钟分时 · daily_onemonth 日线 · index_sh_daily 上证指数 · board_members 板块归属。<br>
风险分为量化归因模型输出，仅用于研究复盘，非投资建议。秒板首触量能采用「首触bar成交额/全天bar均额」，规避秒板首根无前置bar的口径缺陷。
</div>

</div></body></html>'''

out=os.path.join(ROOT,'10点前秒板炸板_分钟线复盘.html')
open(out,'w',encoding='utf-8').write(html)
print('报告已生成:',out,len(html),'字节')
