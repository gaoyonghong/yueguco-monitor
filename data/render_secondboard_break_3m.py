# -*- coding: utf-8 -*-
"""渲染「三个月 · 10点前秒板炸板 分钟线复盘」HTML报告"""
import json, os

BASE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.dirname(BASE)
d=json.load(open(os.path.join(BASE,'secondboard_break_analysis_3m.json'),encoding='utf-8'))
S=d['samples']; br=[s for s in S if s['isBreak']]
def cls(v):
    return 'up' if v>0 else ('down' if v<0 else '')
def fmt(v,suf='',dig=2): return '—' if v is None else f'{v:.{dig}f}{suf}'
n_high=sum(1 for s in br if s['riskScore']>=60)
n_mid=sum(1 for s in br if 40<=s['riskScore']<60)
cmp_rows=''.join(f'<tr><td class="l">{c["label"]}</td><td class="up">{c["break"]}</td><td class="down">{c["seal"]}</td><td>{round(c["break"]-c["seal"],2):+}</td></tr>' for c in d['compare'])
reason_items=''.join(f'<span class="tag">{k} ×{v}</span>' for k,v in d['reason_dist'].items())

cards=''
for s in br:
    rp=s['replay'] or {}
    lv=s['riskLevel']; lvcls='high' if lv=='高危' else ('mid' if lv=='中等' else 'low')
    tl=''
    for t in rp.get('timeline',[])[:6]:
        tag='封' if t['seal'] else '开'; sc2='seal' if t['seal'] else 'brk'
        tl+=f'<div class="tlbar {sc2}"><span class="tt">{t["t"]}</span><span class="tp">{t["c"]}</span><span class="ts">{tag}</span><span class="ta">{int(t["amt"])}万</span></div>'
    reasons=''.join(f'<li><b>{r["tag"]}</b>：{r["desc"]}</li>' for r in s['reasons'][:4])
    m=s['market']; bd=s['board']; v=s['volume']; ps=s['position']
    brk=next((f['v'] for f in s['riskFactors'] if f['k']=='开板次数'),0)
    cards+=f'''
<div class="case">
 <div class="casehead"><div class="casetitle"><b>{s['name']}</b> <span class="code">{s['code']}</span> <span class="date">{s['date']}</span></div><div class="risk {lvcls}">{s['riskScore']} <small>{lv}</small></div></div>
 <div class="metrics">
  <div><span>首触/回落</span><b class="up">{s['core']['firstTouch']} / -{s['core']['fallFromLimit']}%</b></div>
  <div><span>收盘涨幅</span><b class="{cls(s['core']['chgClose'])}">{fmt(s['core']['chgClose'],'%')}</b></div>
  <div><span>守板</span><b>{rp.get('holdMin','—')}分 ({fmt(rp.get('holdRatio',0)*100,'%',0)})</b></div>
  <div><span>开板</span><b class="up">{brk}次</b></div>
  <div><span>首触承接</span><b>{fmt(rp.get('sealVolX'),'x',1)}</b></div>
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
<title>月股池 · 三个月秒板炸板 分钟线复盘</title><style>
*{{margin:0;padding:0;box-sizing:border-box}}
body{{font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:#0d1117;color:#e6edf3;line-height:1.7;padding:0 0 60px}}
.wrap{{max-width:940px;margin:0 auto;padding:0 20px}}
h1{{font-size:25px;margin:32px 0 6px;color:#f0f6fc}}
.sub{{color:#8b949e;font-size:13px;margin-bottom:24px;line-height:1.6}}
h2{{font-size:18px;margin:36px 0 12px;padding-left:11px;border-left:4px solid #2f81f7;color:#f0f6fc}}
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
.casetitle{{font-size:15px}}.casetitle .code{{color:#8b949e;font-size:12px;margin-left:6px}}.casetitle .date{{color:#8b949e;font-size:11px;margin-left:8px}}
.risk{{font-size:19px;font-weight:700;padding:3px 12px;border-radius:8px}}.risk small{{font-size:11px;font-weight:400}}
.risk.high{{color:#f85149;background:rgba(248,81,73,.12)}}.risk.mid{{color:#d29922;background:rgba(210,153,34,.12)}}.risk.low{{color:#3fb950;background:rgba(63,185,80,.12)}}
.metrics{{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin:10px 0}}
.metrics>div{{text-align:center;background:#0d1117;border-radius:6px;padding:7px 4px}}
.metrics span{{display:block;font-size:10px;color:#8b949e}}.metrics b{{font-size:12.5px;color:#e6edf3}}
.env{{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}}
.envtag{{font-size:11px;color:#8b949e;background:#0d1117;padding:4px 9px;border-radius:6px;border:1px solid #21262d}}.envtag b{{color:#c9d1d9}}
.reasons ul{{margin:6px 0 8px 18px;font-size:12.5px}}.reasons li{{margin:3px 0}}
.timeline{{display:grid;grid-template-columns:repeat(6,1fr);gap:4px;margin-top:8px}}
.tlbar{{display:flex;justify-content:space-between;font-size:10px;padding:4px 6px;border-radius:4px}}
.tlbar.seal{{background:rgba(248,81,73,.12);color:#f85149}}.tlbar.brk{{background:rgba(63,185,80,.1);color:#3fb950}}
.tlbar .tt{{color:#8b949e}}.tlbar .ta{{color:#6e7681}}
.foot{{color:#8b949e;font-size:11px;margin-top:40px;padding-top:16px;border-top:1px solid #30363d}}
</style></head><body><div class="wrap">

<h1>月股池 · 三个月秒板炸板 分钟线复盘</h1>
<div class="sub">样本区间 {d['range']} · 股池125只 · 15分钟分时逐bar复盘 · 秒板{d['total']}例（炸板{d['nBreak']} / 封稳{d['nSeal']}）· 生成 2026-12-21<br>
<span class="down">数据口径：三个月分析采用15分钟粒度（新浪 scale=15，覆盖76交易日）。5分钟仅覆盖22日、东财全线连接重置、腾讯历史分钟501，故15分钟为覆盖三个月的最细可用粒度。</span></div>

<div class="box key">
<b>核心结论（三个月大样本）</b>
<p>近三月股池共 <b>{d['total']}</b> 例「10点前秒板」，其中 <b class="up">{d['nBreak']}例炸板</b>（{round(d['nBreak']/d['total']*100)}%）。秒板炸板的第一驱动仍是<strong>承接力</strong>：炸板组守板仅 <b class="up">{next(c['break'] for c in d['compare'] if c['key']=='holdMin')}分钟</b>（封稳组 {next(c['seal'] for c in d['compare'] if c['key']=='holdMin')}分钟），首因中「触板即砸+承接不足」占 {d['reason_dist'].get('触板即砸',0)+d['reason_dist'].get('承接不足',0)}/{d['nBreak']}。</p>
<p>三个月样本带来两个<strong>新认知</strong>：<b class="blue">① 首触承接倍是第三强因子</b>——炸板组仅 {next(c['break'] for c in d['compare'] if c['key']=='sealVolX')}x、封稳组 {next(c['seal'] for c in d['compare'] if c['key']=='sealVolX')}x，<strong>秒板首触放量越足越易封稳，缩量秒板才是出货陷阱</strong>；<b class="blue">② 个股位置几乎无区分度</b>——60日分位 48.2% vs 47.0%、20日乖离 4.5% vs 6.5%（炸板反而更低），已降为观察项不再计入风险分。</p>
<p>打板风险分：炸板组均值 <b class="up">{d['stats']['risk_break']}</b> vs 封稳组 <b class="down">{d['stats']['risk_seal']}</b>，区分度显著。</p>
</div>

<div class="grid">
<div class="card"><div class="num red">{d['nBreak']}</div><div class="lbl">秒板炸板样本(3月)</div></div>
<div class="card"><div class="num red">{n_high}</div><div class="lbl">高危风险分(≥60)</div></div>
<div class="card"><div class="num yel">{d['stats']['board_zero_zt']}/{d['stats']['n_break']}</div><div class="lbl">板块0涨停(无联动)</div></div>
<div class="card"><div class="num grn">{d['stats']['risk_seal']}</div><div class="lbl">封稳组风险分(对照)</div></div>
</div>

<h2>一、炸板 vs 封稳：三个月因子对比</h2>
<div class="box">
<table><tr><th>因子</th><th>炸板组(均值)</th><th>封稳组(均值)</th><th>差异</th></tr>{cmp_rows}</table>
<p class="down">解读：守板占比 0.11 vs 0.94、开板次数 1.23 vs 0.30、首触承接 5.7x vs 10.0x 是最强区分因子（IC绝对值 0.94/0.62/0.57）。板块涨停 0.33 vs 1.5 家仍有明显差异。个股位置、大盘涨跌的区分度在三个月样本下显著减弱。</p>
</div>

<h2>二、大盘环境与板块联动</h2>
<div class="grid">
<div class="card"><div class="num">{d['stats']['market_down']}/{d['stats']['n_break']}</div><div class="lbl">炸板日大盘下跌</div></div>
<div class="card"><div class="num">{d['stats']['market_below20']}/{d['stats']['n_break']}</div><div class="lbl">炸板日大盘破20线</div></div>
<div class="card"><div class="num red">{d['stats']['board_zero_zt']}/{d['stats']['n_break']}</div><div class="lbl">最关联板块0涨停</div></div>
<div class="card"><div class="num yel">{d['stats']['board_neg']}/{d['stats']['n_break']}</div><div class="lbl">板块平均涨幅为负</div></div>
</div>
<div class="box warn">
<p><b>板块联动仍是关键胜负手。</b> {d['stats']['board_zero_zt']}/{d['stats']['n_break']} 例炸板发生在「最关联板块当日0家涨停」的孤军作战环境；封稳组板块平均1.5家涨停、板块均涨+1.4%。打板前先看板块：同题材无跟风涨停、板块飘绿时，秒板多为资金 solo 诱多。</p>
<p>大盘环境在三个月样本中区分度下降（炸板日下跌 {d['stats']['market_down']}/{d['stats']['n_break']}），但在破20线的弱势环境下炸板幅度更深、次日亏钱效应更强。</p>
</div>

<h2>三、炸板首因分布</h2>
<div class="box">{reason_items}
<p style="margin-top:10px">归因基于15分钟级复盘：承接力（触板即砸/承接不足/守板偏弱）主导，其次为封单偏弱、板块无联动等。</p>
</div>

<h2>四、逐案例复盘（{d['nBreak']}例，按风险分降序）</h2>
<div class="sub">每例展示首触后6根15分钟bar的价格与封/开状态（<span class="up">红=封板</span> / <span class="down">绿=开板</span>），以及四维环境与炸板归因。</div>
{cards}

<h2>五、打板风险评判规则（三个月IC校准）</h2>
<div class="box danger">
<b>风险分权重（0-100，越高越危险，按三个月因子|IC|校准）：</b>
<p>守板占比32 + 开板次数20 + 首触承接倍18 + 板块涨停15 + 板块均涨7 + 全天量比6 + 大盘4；个股位置（分位/乖离）因三个月IC≈0降为观察项、不计分。实测炸板组均值 {d['stats']['risk_break']}、封稳组 {d['stats']['risk_seal']}。</p>
<b>高危组合（命中即规避秒板追打）：</b>
<ul>
<li><b>承接真空</b>：首触后1~2根bar内即开板、守板占比&lt;0.15；</li>
<li><b>缩量秒板</b>：首触承接倍&lt;6x（封稳组均值10x），封单资金不足、疑似诱多出货；</li>
<li><b>反复开板</b>：开板≥2次，封单被持续消耗；</li>
<li><b>无板块联动</b>：最关联板块0家涨停 + 板块均涨&lt;0，孤军作战。</li>
</ul>
<p class="down">与一月版结论的差异：三个月大样本显示「个股高位」并非秒板炸板的可靠因子（IC≈0），已剔除；「首触放量」方向也从"巨量派发"修正为"放量更稳、缩量更险"。</p>
</div>

<div class="foot">
数据来源：月股池监控APP（pool_current 125只）· minute15_3month 15分钟分时 · daily_network 日线 · index_sh_daily 上证指数 · board_members 板块归属。<br>
风险分为量化归因模型输出，仅用于研究复盘，非投资建议。首触承接倍 = 首触bar成交额/全天bar均额。
</div>
</div></body></html>'''
out=os.path.join(ROOT,'10点前秒板炸板_三个月复盘.html')
open(out,'w',encoding='utf-8').write(html)
print('报告已生成:',out,len(html),'字节','案例卡片',html.count('class="case"'))
