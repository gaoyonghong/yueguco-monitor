# -*- coding: utf-8 -*-
"""根据 lian_analysis.json 生成连板环境研报HTML"""
import json, os
BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
d = json.load(open(os.path.join(BASE,'lian_analysis.json'), encoding='utf-8'))
A = d['analysis']

def series(groups):
    return [g['group'] for g in groups]
def rates(groups):
    return [g['rate'] for g in groups]
def ns(groups):
    return [g['n'] for g in groups]

def table_html(groups, head='分组'):
    s = f'<table><tr><th class="l">{head}</th><th>样本数</th><th>连板数</th><th>连板率</th></tr>'
    for g in groups:
        rate = g['rate']
        cls = 'red' if rate>=25 else ('green' if rate<8 else '')
        s += f'<tr><td class="l">{g["group"]}</td><td>{g["n"]}</td><td>{g["lian"]}</td><td class="{cls}"><b>{rate}%</b></td></tr>'
    return s + '</table>'

# 交叉矩阵数据（高开 x 首封时段）
rows = d['rows']
def ob(r):
    o=r['ret_open']
    return '低开<0' if o<0 else ('平开0-2%' if o<2 else ('小高开2-4%' if o<4 else ('中高开4-6%' if o<6 else '大高开≥6%')))
from collections import defaultdict
cross = defaultdict(list)
for r in rows:
    cross[(ob(r), r['slot'])].append(r['is_lian'])
ob_order = ['低开<0','平开0-2%','小高开2-4%','中高开4-6%','大高开≥6%']
slot_order = ['秒板(≤09:35)','早盘(09:35-10:00)','上午(10:00-11:30)','下午(13:00+)']
matrix = []
for o in ob_order:
    line=[]
    for sl in slot_order:
        v=cross.get((o,sl),[])
        line.append({'n':len(v),'rate':round(sum(v)/len(v)*100,1) if v else None})
    matrix.append(line)

# 高开x首封 柱状图数据
bar_ob = A['高开幅度']
bar_slot = A['首封时段']

html = f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>前两只首板 · 连板环境研究</title>
<script src="https://cdn.jsdelivr.net/npm/echarts@5/dist/echarts.min.js"></script>
<style>
  :root{{--up:#c62828;--down:#2e7d32;--ink:#1a2330;--sub:#5a6675;--line:#e3e8ee;--bg:#f5f7fa;--card:#fff;--accent:#1a4d7a;--gold:#b8860b;}}
  *{{box-sizing:border-box;}}
  body{{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;line-height:1.7;font-size:15px;}}
  .wrap{{max-width:1140px;margin:0 auto;padding:32px 22px 80px;}}
  header.hero{{background:linear-gradient(135deg,#15324f 0%,#245b86 100%);color:#fff;border-radius:16px;padding:38px 42px;margin-bottom:26px;box-shadow:0 8px 28px rgba(20,50,80,.22);}}
  header.hero h1{{margin:0 0 10px;font-size:29px;letter-spacing:.5px;}}
  header.hero .meta{{opacity:.9;font-size:14px;}}
  header.hero .badge{{display:inline-block;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.3);padding:4px 12px;border-radius:20px;font-size:12px;margin-right:8px;margin-top:14px;}}
  .card{{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:26px 28px;margin-bottom:22px;box-shadow:0 2px 10px rgba(30,50,70,.04);}}
  h2{{font-size:21px;margin:0 0 18px;padding-left:12px;border-left:4px solid var(--accent);color:#12243a;}}
  h3{{font-size:16px;margin:22px 0 10px;color:#1a3a5c;}}
  .tldr{{background:linear-gradient(180deg,#fbfdff,#f4f9ff);border:1px solid #cfe0f0;}}
  .tldr .verdict{{font-size:16px;font-weight:600;color:#0f3b63;line-height:2;}}
  .kpi-grid{{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:20px 0 6px;}}
  .kpi{{background:#fff;border:1px solid var(--line);border-radius:12px;padding:18px 16px;text-align:center;}}
  .kpi .num{{font-size:28px;font-weight:700;line-height:1.2;}}
  .kpi .lab{{font-size:12px;color:var(--sub);margin-top:6px;}}
  table{{width:100%;border-collapse:collapse;margin:12px 0;font-size:14px;}}
  th,td{{border:1px solid var(--line);padding:8px 10px;text-align:center;}}
  th{{background:#eef3f8;color:#26435f;font-weight:600;}}
  td.l,th.l{{text-align:left;}}
  tr:nth-child(even) td{{background:#fafbfd;}}
  .red{{color:var(--up);}} .green{{color:var(--down);}}
  .chart{{width:100%;height:360px;}}
  .note{{background:#fff9e9;border:1px solid #f0dca0;border-radius:10px;padding:12px 16px;font-size:13px;color:#7a5b12;margin:12px 0;}}
  .warn{{background:#fdf0ef;border:1px solid #f0c4c0;border-radius:10px;padding:12px 16px;font-size:13px;color:#a2342b;margin:12px 0;}}
  .good{{background:#eef7f0;border:1px solid #bcdcc4;border-radius:10px;padding:12px 16px;font-size:13px;color:#25663a;margin:12px 0;}}
  .flow{{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0;}}
  .step{{flex:1;min-width:210px;background:#f7fafc;border:1px solid #d8e2ec;border-radius:10px;padding:14px;}}
  .step .n{{display:inline-block;width:24px;height:24px;line-height:24px;background:var(--accent);color:#fff;border-radius:50%;text-align:center;font-size:13px;margin-bottom:8px;}}
  .step .t{{font-weight:600;color:#173a5b;font-size:14px;}}
  .pill{{display:inline-block;padding:3px 10px;border-radius:14px;font-size:12px;margin:2px;background:#eef3f8;color:#26435f;}}
  .pill.hot{{background:#fdecec;color:#b71c1c;}}
  .pill.cold{{background:#eef7f0;color:#25663a;}}
  .matrix td{{font-weight:600;}}
  .disclaimer{{text-align:center;color:#98a4b3;font-size:12px;margin-top:30px;}}
</style>
</head>
<body>
<div class="wrap">
<header class="hero">
  <h1>前两只首板 · 连板环境研究</h1>
  <div class="meta">样本：月股池125只 · 每日首封最早前两只 · 347笔 · 区间 2025-12-08 ~ 2026-12-07</div>
  <div>
    <span class="badge">连板定义：次日收盘封涨停</span>
    <span class="badge">基准连板率 16.1%</span>
    <span class="badge">三维：高开 / 大盘 / 板块地位</span>
  </div>
</header>

<div class="card tldr">
  <h2>核心结论（先看这里）</h2>
  <div class="verdict">
    1. <b>高开幅度是压倒性因子</b>：高开≥8%的连板率 <span class="red">60.0%</span>，低开仅 <span class="green">3.3%</span>，相差18倍。这是决定连板的第一变量。<br>
    2. <b>低开几乎是连板死刑</b>：120笔低开样本仅4笔连板；即使首封是秒板，低开/平开时连板率也只有10%。<br>
    3. <b>秒板是最强的"打板前"信号</b>：秒板(≤09:35)连板率 <span class="red">26.4%</span>，是上午板(9.1%)的近3倍，是唯一在买入前就能判断的有效因子。<br>
    4. <b>大盘的作用被高估了</b>：对"前两只"这种强势股，站上20日线(16.6%)与跌破(15.7%)几乎无差别——这与全样本结论相反，说明强势股能穿越弱势大盘。<br>
    5. <b>板块联动不是越多越好</b>：2-3只联动时连板率最高(18.8%)，≥7只共振反而降到12.5%——过度共振意味着分歧与获利盘。
  </div>
  <div class="kpi-grid">
    <div class="kpi"><div class="num">347</div><div class="lab">前两只样本数</div></div>
    <div class="kpi"><div class="num red">56</div><div class="lab">连板笔数</div></div>
    <div class="kpi"><div class="num">16.1%</div><div class="lab">基准连板率</div></div>
    <div class="kpi"><div class="num red">60%</div><div class="lab">高开≥8%连板率</div></div>
  </div>
</div>

<div class="card">
  <h2>维度一 · 高开幅度：第一决定因子</h2>
  <p>次日开盘相对涨停买入价的涨幅。这是<b>次日竞价阶段</b>可观察的信号，用于决定"持仓搏连板 or 竞价卖出"，而非打板前的选股依据。</p>
  <div id="chart_open" class="chart"></div>
  {table_html(bar_ob, '高开区间')}
  <div class="good"><b>规律</b>：连板率随高开幅度单调递增，且在高开≥6%后加速。低开、平开两个区间合计222笔，仅14笔连板(6.3%)——<b>竞价低开或平开，隔日竞价卖出是更优解</b>。</div>
</div>

<div class="card">
  <h2>维度二 · 大盘位置：对强势股区分度很弱</h2>
  <p>大盘涨跌与20日线位置。意外的是，在这个"每日最强前两只"样本里，大盘几乎不影响连板概率。</p>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
    <div><h3>大盘当日涨跌</h3><div id="chart_idx" class="chart" style="height:300px;"></div>{table_html(A['大盘涨跌'],'涨跌区间')}</div>
    <div><h3>大盘相对20日线</h3><div id="chart_ma" class="chart" style="height:300px;"></div>{table_html(A['大盘20日线'],'位置')}</div>
  </div>
  <div class="note"><b>与研报全样本结论的差异</b>：全536笔首板里"大盘小涨0.5-2%胜率更高"，但那是包含弱势股的平均效应。对"前两只"强势股，资金赚的是个股辨识度的钱，大盘环境被个股强度覆盖。<b>结论：打前两只首板，不必过度纠结大盘，但大盘中涨(1-2%)时连板率仍有抬升(24.4%)。</b></div>
</div>

<div class="card">
  <h2>维度三 · 板块地位：用可获取代理指标</h2>
  <p>历史逐日行业归属与题材热度无法回溯（东财涨停池历史日期无效），改用<b>封单额、首封时段、当日池内涨停联动数、个股排名</b>代理"日内地位/资金认可度"。</p>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
    <div><h3>首封时段（最强代理）</h3><div id="chart_slot" class="chart" style="height:300px;"></div>{table_html(bar_slot,'首封时段')}</div>
    <div><h3>当日池内涨停联动数</h3><div id="chart_link" class="chart" style="height:300px;"></div>{table_html(A['当日联动数'],'联动数')}</div>
  </div>
  <h3>封单额与排名</h3>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
    <div>{table_html(A['封单额'],'封单额')}</div>
    <div>{table_html(A['排名'],'日内排名')}</div>
  </div>
  <div class="warn"><b>两个反直觉点</b>：① 封单≥1亿的连板率(14.4%)反而不如5000万-1亿(17.7%)——过大封单可能是大盘股，封单率相对流通盘不高；② 联动≥7只共振时连板率最低(12.5%)，<b>板块涨停潮往往意味着明日分歧</b>。封单<1000万组仅13笔(多为ST/低价股)，46.2%的连板率样本太小，不足以作为依据。</div>
</div>

<div class="card">
  <h2>可操作交叉矩阵 · 高开 × 首封时段</h2>
  <p>把"打板前可知的首封时段"与"次日竞价可知的高开幅度"交叉，得到最实用的连板概率矩阵。格子内为连板率（样本数）。</p>
  <table class="matrix">
    <tr><th class="l">高开＼首封</th>''' + ''.join(f'<th>{sl}</th>' for sl in slot_order) + '</tr>'
for i,o in enumerate(ob_order):
    html += f'<tr><td class="l">{o}</td>'
    for j,sl in enumerate(slot_order):
        m=matrix[i][j]
        if m['rate'] is None:
            html += '<td style="color:#bbb;">—</td>'
        else:
            cls='red' if m['rate']>=40 else ('green' if m['rate']<8 else '')
            html += f'<td class="{cls}">{m["rate"]}%<br><span style="font-size:11px;color:#98a4b3;">n={m["n"]}</span></td>'
    html += '</tr>'
html += '''</table>
  <div class="good"><b>最有利格子</b>：大高开≥6% × 秒板(<span class="red">63.2%</span>, n=19)、中高开4-6% × 秒板(<span class="red">55.6%</span>, n=9)、小高开2-4% × 下午板(50%, n=8但偏小)。<br>
  <b>最危险格子</b>：低开 × 上午/早盘板(<span class="green">0%</span>)、平开 × 下午板(<span class="green">0%</span>)。</div>
</div>

<div class="card">
  <h2>最优条件组合</h2>
  <p>三条件同时满足的连板率排序（样本≥8笔）。</p>
  <table><tr><th class="l">条件组合</th><th>样本数</th><th>连板数</th><th>连板率</th><th>均收益</th></tr>'''
for x in A['最优组合'][:8]:
    cls='red' if x['rate']>=35 else ''
    html += f'<tr><td class="l">{x["cond"]}</td><td>{x["n"]}</td><td>{x["lian"]}</td><td class="{cls}"><b>{x["rate"]}%</b></td><td>{x["avg_ret"]}%</td></tr>'
html += '''</table>
  <div class="note">注意：高开≥4%是次日竞价才能观测的，属于"加仓/持有"决策；"大盘站线"在此几乎不影响结果（46.9% vs 46.4%），进一步印证大盘对前两只不重要。<b>可落地的判定式：高开≥4% + 联动≥2只 → 连板率约46%，均收益+4.3%。</b></div>
</div>

<div class="card">
  <h2>实战判定清单</h2>
  <h3>一、打板前（当日盘中，决定要不要打）</h3>
  <div class="flow">
    <div class="step"><span class="n">1</span><div class="t">首封时段</div><div>优先秒板(≤09:35)，连板率26.4%；上午10点后封板连板率仅9.1%，降级。</div></div>
    <div class="step"><span class="n">2</span><div class="t">日内地位</div><div>取首封最早的前两只；第1只(17.6%)略优于第2只(14.1%)。</div></div>
    <div class="step"><span class="n">3</span><div class="t">板块联动</div><div>当日池内有2-3只涨停最佳(18.8%)；孤股(11.7%)与涨停潮(12.5%)都降权。</div></div>
    <div class="step"><span class="n">4</span><div class="t">大盘</div><div>不必作为否决项；中涨1-2%时略加分，破线不否决。</div></div>
  </div>
  <h3>二、次日竞价（决定搏连板还是竞价卖）</h3>
  <div class="flow">
    <div class="step"><span class="n">1</span><div class="t">高开≥6%</div><div class="t pill hot">强烈持有</div><div>连板率33-60%，若叠加秒板达63%。除非一字开板秒砸，否则持有。</div></div>
    <div class="step"><span class="n">2</span><div class="t">高开2-4%</div><div class="t pill">观察</div><div>连板率21.8%，看首封质量：秒板可持，上午板建议竞价卖。</div></div>
    <div class="step"><span class="n">3</span><div class="t">平开0-2%</div><div class="t pill cold">倾向卖</div><div>连板率9.8%，秒板也只有15%。竞价卖出落袋为安。</div></div>
    <div class="step"><span class="n">4</span><div class="t">低开&lt;0</div><div class="t pill cold">坚决卖</div><div>连板率3.3%，120笔仅4笔连板，秒板也救不回。无条件竞价卖。</div></div>
  </div>
</div>

<div class="card">
  <h2>数据说明与局限</h2>
  <p class="note">
    · <b>连板定义</b>：次日收盘涨幅 ≥ 涨停幅度×0.9（主板10%/创业板科创20%）。经验证该阈值下86笔与1.0之间有明显断层，判定干净。<br>
    · <b>样本</b>：每日首板前两只共347笔，连板56笔。首封时间来自通达信涨停专题（精确到秒），行情来自通达信本地日线。<br>
    · <b>板块地位为代理指标</b>：因历史逐日行业归属/题材热度无法回溯，用封单额、首封时段、联动数代替。这是本研究最大的数据局限。<br>
    · <b>成交额维度已剔除</b>：回测数据中成交额字段单位解析异常（全部挤在12.6-13.4亿），不可用。<br>
    · <b>幸存者/选择偏差</b>：仅统计"首封前两只"，本身已是当日最强个股，连板率天然高于全样本；本研究的价值在于这347笔<b>内部</b>的相对比较，而非绝对收益预期。
  </p>
  <p class="warn"><b>风险提示</b>：本报告基于历史数据回测，仅供研究参考，不构成投资建议。打板为高风险交易，实盘需考虑封单能否成交、滑点、题材持续性与监管环境。过往表现不预示未来收益。市场有风险，投资需谨慎。</p>
</div>

<div class="disclaimer">月股池量化研究 · 生成于 2026-12-09</div>
</div>

<script>
const baseRate = 16.1;
function bar(id, groups, title){{
  const ch = echarts.init(document.getElementById(id));
  ch.setOption({{
    title:{{text:title,left:'center',textStyle:{{fontSize:13,color:'#5a6675'}}}},
    tooltip:{{trigger:'axis',formatter:p=>p[0].name+'<br/>连板率 <b>'+p[0].value+'%</b> (n='+nsMap[id][p[0].dataIndex]+')'}},
    grid:{{left:45,right:16,top:44,bottom:60}},
    xAxis:{{type:'category',data:seriesMap[id],axisLabel:{{interval:0,rotate:22,fontSize:11}}}},
    yAxis:{{type:'value',name:'连板率%',max:70}},
    series:[{{type:'bar',data:ratesMap[id],barWidth:'52%',
      itemStyle:{{color:p=>p.value>=baseRate?'#c62828':'#7fa8c9',borderRadius:[4,4,0,0]}},
      label:{{show:true,position:'top',fontSize:11,formatter:'{{c}}%'}},
      markLine:{{silent:true,data:[{{yAxis:baseRate,name:'基准'}}],lineStyle:{{color:'#888',type:'dashed'}},label:{{formatter:'基准16.1%',fontSize:10}}}}
    }}]
  }});
}}
const seriesMap={{}},ratesMap={{}},nsMap={{}};
seriesMap['chart_open']={json.dumps(series(bar_ob),ensure_ascii=False)}; ratesMap['chart_open']={json.dumps(rates(bar_ob))}; nsMap['chart_open']={json.dumps(ns(bar_ob))};
seriesMap['chart_idx']={json.dumps(series(A['大盘涨跌']),ensure_ascii=False)}; ratesMap['chart_idx']={json.dumps(rates(A['大盘涨跌']))}; nsMap['chart_idx']={json.dumps(ns(A['大盘涨跌']))};
seriesMap['chart_ma']={json.dumps(series(A['大盘20日线']),ensure_ascii=False)}; ratesMap['chart_ma']={json.dumps(rates(A['大盘20日线']))}; nsMap['chart_ma']={json.dumps(ns(A['大盘20日线']))};
seriesMap['chart_slot']={json.dumps(series(bar_slot),ensure_ascii=False)}; ratesMap['chart_slot']={json.dumps(rates(bar_slot))}; nsMap['chart_slot']={json.dumps(ns(bar_slot))};
seriesMap['chart_link']={json.dumps(series(A['当日联动数']),ensure_ascii=False)}; ratesMap['chart_link']={json.dumps(rates(A['当日联动数']))}; nsMap['chart_link']={json.dumps(ns(A['当日联动数']))};
bar('chart_open',null,'高开幅度 → 连板率');
bar('chart_idx',null,'大盘涨跌 → 连板率');
bar('chart_ma',null,'20日线位置 → 连板率');
bar('chart_slot',null,'首封时段 → 连板率');
bar('chart_link',null,'涨停联动数 → 连板率');
</script>
</body>
</html>'''

out = os.path.join(ROOT, '前两只首板_连板环境研究.html')
open(out,'w',encoding='utf-8').write(html)
print('已生成:', out, f'({len(html)} 字符)')
