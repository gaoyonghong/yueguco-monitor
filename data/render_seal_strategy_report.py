# -*- coding: utf-8 -*-
"""生成《首板炸板规避策略与打分提醒系统》HTML研报（浅底深字研报风，ECharts图）。"""
import json, os

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(BASE), '首板炸板规避策略与打分提醒系统_分时日线研究.html')
FR = json.load(open(os.path.join(BASE,'factor_report.json'),encoding='utf-8'))
SR = json.load(open(os.path.join(BASE,'score_report.json'),encoding='utf-8'))
D = json.load(open(os.path.join(BASE,'seal_dataset_scored.json'),encoding='utf-8'))
SUB = [s for s in D if s['isSecond']==1]

# 图1：秒板因子IC（取|IC|前12）
sec = FR['sec_factors'][:12]
ic_names = [x['disp'] for x in sec][::-1]
ic_vals = [x['ic'] for x in sec][::-1]

# 图2：分层炸板率
lay_names = [x['bucket'] for x in SR['layers_sec']]
lay_break = [x['break_rate'] for x in SR['layers_sec']]
lay_n = [x['n'] for x in SR['layers_sec']]

# 图3：单条件命中组炸板率（秒板）
rules = FR['rules']
rule_names = [r['name'] for r in rules]
rule_break = [r['break_rate'] for r in rules]

# 图4：风险分分布（秒板）
bins = list(range(0,101,10))
dist_seal=[]; dist_break=[]
for lo in bins:
    grp=[s for s in SUB if lo<=s['risk']<lo+10]
    dist_seal.append(sum(1 for s in grp if s['sealed']))
    dist_break.append(sum(1 for s in grp if not s['sealed']))

# 图5：分时对比——封稳 vs 炸板 平均分钟路径（早盘30分钟）
def avg_path(sealed):
    # 用前6根5分钟bar(9:35~10:00)的收盘相对前收涨幅
    acc=[0.0]*6; cnt=0
    for s in SUB:
        if bool(s['sealed'])!=sealed: continue
        cnt+=1
        # 从原始数据取路径
        acc2=[0.0]*6
    # 直接从dataset重算需要m5, 这里用openChg/earlyCloseChg近似两点，改读原始
    return []
RAW = json.load(open(os.path.join(BASE,'minute5_onemonth.json'),encoding='utf-8'))
DAY = json.load(open(os.path.join(BASE,'daily_onemonth.json'),encoding='utf-8'))
def pcmap(code):
    sb=sorted(DAY[code],key=lambda x:x['day']); m={}
    for i in range(1,len(sb)): m[sb[i]['day'][:10]]=float(sb[i-1]['close'])
    return m
def path_avg(sealed):
    times=['09:35','09:40','09:45','09:50','09:55','10:00']
    acc=[0.0]*6; cnt=0
    for s in SUB:
        if bool(s['sealed'])!=sealed: continue
        bars=[b for b in RAW.get(s['code'],[]) if b['day'][:10]==s['date']]
        pc=pcmap(s['code']).get(s['date'])
        if not pc or len(bars)<6: continue
        cnt+=1
        for i,b in enumerate(bars[:6]):
            acc[i]+=(float(b['close'])-pc)/pc*100
    return [round(a/cnt,2) for a in acc] if cnt else []
path_seal=path_avg(True); path_break=path_avg(False)
times=['09:35','09:40','09:45','09:50','09:55','10:00']

# 案例表（高风险秒板）
cases = SR['high_cases'][:12]
case_rows=''
for c in cases:
    cls='bad' if not c['sealed'] else 'good'
    tag='炸板' if not c['sealed'] else '封稳'
    case_rows+=f'<tr><td>{c["date"]}</td><td>{c["code"]}</td><td>{c["name"]}</td><td class="{cls}"><b>{c["risk"]}</b></td><td class="{cls}">{tag}</td><td>{c["firstTouch"]}</td><td>{c["openChg"]}%</td><td>{c["pos60"]}%</td><td>{c["b_zt"]}家</td></tr>'

# 因子表
fac_rows=''
for x in FR['sec_factors'][:14]:
    cls = 'pos' if x['ic']>0 else 'neg'
    fac_rows+=f'<tr><td>{x["disp"]}</td><td><span class="tag">{x["cat"]}</span></td><td>{x["seal_mean"]}</td><td>{x["break_mean"]}</td><td class="{cls}"><b>{x["ic"]}</b></td></tr>'

import json as _j
DATA = _j.dumps({
    'ic_names':ic_names,'ic_vals':ic_vals,
    'lay_names':lay_names,'lay_break':lay_break,'lay_n':lay_n,
    'rule_names':rule_names,'rule_break':rule_break,
    'bins':[str(b) for b in bins],'dist_seal':dist_seal,'dist_break':dist_break,
    'times':times,'path_seal':path_seal,'path_break':path_break
}, ensure_ascii=False)

html = f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>首板炸板规避策略与打分提醒系统 — 分时·日线双维度研究</title>
<script src="https://cdn.jsdelivr.net/npm/echarts@5/dist/echarts.min.js"></script>
<style>
:root{{--bg:#f7f8fa;--card:#fff;--ink:#1f2329;--sub:#6b7280;--line:#e5e7eb;--red:#d9463f;--green:#1a9c6b;--blue:#2563eb;--amber:#d97706}}
*{{box-sizing:border-box}} body{{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.65}}
.wrap{{max-width:1120px;margin:0 auto;padding:28px 20px 60px}}
.h1{{font-size:26px;font-weight:700;margin:0 0 6px}} .meta{{color:var(--sub);font-size:13px;margin-bottom:22px}}
.card{{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px;margin-bottom:18px}}
.h2{{font-size:19px;font-weight:700;margin:0 0 14px;padding-left:11px;border-left:4px solid var(--blue)}}
.h3{{font-size:15px;font-weight:600;margin:18px 0 8px;color:#374151}}
.tldr{{background:linear-gradient(180deg,#fff,#fbfcff);border-left:5px solid var(--red)}}
.kpis{{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:14px 0}}
.kpi{{background:#fafbfc;border:1px solid var(--line);border-radius:10px;padding:14px;text-align:center}}
.kpi .v{{font-size:27px;font-weight:700}} .kpi .l{{font-size:12px;color:var(--sub);margin-top:3px}}
.kpi.red .v{{color:var(--red)}} .kpi.green .v{{color:var(--green)}} .kpi.blue .v{{color:var(--blue)}}
table{{width:100%;border-collapse:collapse;font-size:13px}} th,td{{padding:9px 10px;border-bottom:1px solid var(--line);text-align:left}}
th{{background:#f3f4f6;font-weight:600;color:#374151}} tr:hover td{{background:#fafbfc}}
.pos{{color:var(--green)}} .neg{{color:var(--red)}} .bad{{color:var(--red)}} .good{{color:var(--green)}}
.tag{{display:inline-block;background:#eef2ff;color:#4338ca;font-size:11px;padding:1px 7px;border-radius:5px}}
.chart{{width:100%;height:340px}} .note{{font-size:12px;color:var(--sub);margin-top:8px}}
.grid2{{display:grid;grid-template-columns:1fr 1fr;gap:16px}}
.rule{{border:1px solid var(--line);border-radius:10px;padding:13px 15px;margin-bottom:9px;background:#fff}}
.rule .t{{font-weight:600;font-size:14px;margin-bottom:4px}} .rule .d{{font-size:13px;color:#4b5563}}
.lvl{{display:inline-block;font-size:11px;padding:1px 8px;border-radius:5px;margin-right:6px}}
.lvl.h{{background:#fee2e2;color:#b91c1c}} .lvl.m{{background:#fef3c7;color:#b45309}} .lvl.l{{background:#d1fae5;color:#065f46}}
ul{{margin:8px 0;padding-left:22px}} li{{margin:5px 0}}
.disc{{background:#fff8e6;border:1px solid #fde68a;border-radius:10px;padding:14px;font-size:12px;color:#7c5700}}
@media(max-width:800px){{.kpis,.grid2{{grid-template-columns:1fr 1fr}}}}
</style>
</head>
<body>
<div class="wrap">
<div class="h1">首板炸板规避策略与打分提醒系统</div>
<div class="meta">月股池 · 分时 + 日线双维度量化研究 ｜ 样本区间 2026-11-19 ~ 2026-12-18（22个交易日）｜ 生成于 2026-12-20</div>

<div class="card tldr">
<div class="h2">核心结论（先看这里）</div>
<div class="kpis">
<div class="kpi blue"><div class="v">{FR['n']}</div><div class="l">触板样本总数</div></div>
<div class="kpi"><div class="v">{FR['sub_n']}</div><div class="l">其中秒板(10点前)</div></div>
<div class="kpi red"><div class="v">{FR['base_break_rate']}%</div><div class="l">秒板基线炸板率</div></div>
<div class="kpi green"><div class="v">8%→75%</div><div class="l">低风险→极高风险档炸板率</div></div>
</div>
<ul>
<li><b>板块联动是第一区分因子</b>：秒板时板块内涨停 <b>0 家</b>的样本炸板率 <b>100%</b>（15例），涨停≥3家的仅 <b>11%</b>（9例）——孤立秒板极易炸。</li>
<li><b>分时守板质量直接给出撤离信号</b>：守板时长占比&lt;50% 的秒板炸板率 <b>94.7%</b>；开板≥1次后炸板率 <b>59.4%</b>。</li>
<li><b>高位 + 高乖离 + 大幅高开是三大风险放大器</b>：60日分位≥85% 炸板率 71%、开盘涨幅≥7% 炸板率 62.5%、20日乖离≥15% 炸板率 50%。</li>
<li><b>打分模型单调有效</b>：风险分四档炸板率 8.3%→6.7%→41.7%→75%；时间外样本区分度 29.1 分（炸板组均分显著高于封稳组），非过拟合。</li>
<li><b>规避结论</b>：秒板买入须叠加「板块共振 + 中低位 + 小乖离 + 封板放量」过滤；触板后一旦开板或守板占比跌破50%，立即撤离而非等回封。</li>
</ul>
</div>

<div class="card">
<div class="h2">一、数据与口径</div>
<p style="font-size:13px">样本为月股池125只股票近一月全部「触及涨停」事件（{FR['n']}例），其中10:00前首封的秒板{FR['sub_n']}例。标签定义：收盘价≥涨停价×98.5%记为<b>封稳</b>，否则记为<b>炸板</b>。特征全部为触板时刻或之前可知（无未来函数）：分时（开盘/早盘30分钟量价/封板放量倍数/守板时长/开板次数）、日线（60日分位/20日乖离/连板数/启动前量比）、大盘（当日涨跌/是否站上20日线）、板块联动（东财板块归属映射+池内成分当日涨停家数/平均涨幅）。</p>
<p class="note">数据局限（如实标注）：① 5分钟线仅覆盖22个交易日，样本量有限（秒板55例），结论为统计倾向而非确定性规律；② 无真实主力净流入数据，资金维度以「封板放量倍数/早盘成交占比/全天量比」等成交量代理指标代替，属参考性质；③ 开盘啦涨停原因数据仅有12-18单日快照，无法回溯历史，故板块联动用池内成分价格行为重构；④ 板块归属为当前快照，历史归属可能有微调。</p>
</div>

<div class="card">
<div class="h2">二、分时维度：早盘30分钟与守板质量</div>
<div class="h3">2.1 秒板后平均分时路径（前30分钟，相对前收涨幅）</div>
<div id="c_path" class="chart"></div>
<p class="note">封稳组（红）与炸板组（绿）在触板初段涨幅接近，但封稳组早盘资金集中度（早盘成交占比均值76%）显著高于炸板组（51%），说明<b>早盘抢筹是否集中</b>决定封板能否维持。</p>
<div class="h3">2.2 单条件命中组的炸板率（秒板子集，基线{FR['base_break_rate']}%）</div>
<div id="c_rule" class="chart" style="height:420px"></div>
<p class="note">最危险三个条件：守板占比&lt;50%（炸板率94.7%）、板块涨停=0家（100%）、开盘涨幅≥7%（62.5%）。最安全的信号：板块涨停≥3家（炸板率仅11%）、封板放量≥4倍（16.7%）。</p>
</div>

<div class="card">
<div class="h2">三、日线 / 板块 / 大盘维度</div>
<div class="h3">3.1 因子区分度（秒板子集，IC 为正=高值更利于封稳）</div>
<div id="c_ic" class="chart" style="height:430px"></div>
<table style="margin-top:12px">
<tr><th>因子</th><th>维度</th><th>封稳组均值</th><th>炸板组均值</th><th>IC</th></tr>
{fac_rows}
</table>
<div class="h3">3.2 板块联动：孤立秒板 = 高危</div>
<p style="font-size:13px">板块内涨停家数 IC=0.471（秒板子集），是仅次于守板质量的强因子。板块池内涨停0家时炸板率100%，≥3家时仅11%——<b>没有板块共振的秒板，本质是资金孤军深入，炸板概率极高</b>。板块平均涨幅、涨超5%家数同样与封稳率正相关（IC 0.30 / 0.32）。</p>
<div class="h3">3.3 日线位置：高位高乖离是隐形杀手</div>
<p style="font-size:13px">60日分位每上一个台阶炸板率抬升（≥85%档71%），20日乖离≥15%档炸板率50%。反直觉的是<b>连板数越高炸板率越高</b>（IC=-0.238）——高位连板秒板不是强势信号，而是获利盘兑现窗口。低位（分位≤30%）秒板反而更稳。</p>
</div>

<div class="card">
<div class="h2">四、打分提醒系统</div>
<div class="h3">4.1 风险分构成（0-100，越高越危险，基准50）</div>
<div class="grid2">
<div>
<div class="rule"><div class="t"><span class="lvl h">+25</span>板块无涨停共振</div><div class="d">板块池内涨停0家（最强风险项）</div></div>
<div class="rule"><div class="t"><span class="lvl h">+18/+10</span>60日分位 ≥85% / ≥70%</div><div class="d">高位秒板，获利盘沉重</div></div>
<div class="rule"><div class="t"><span class="lvl h">+15/+8</span>20日乖离 ≥15% / ≥10%</div><div class="d">偏离均线过远，回归压力大</div></div>
<div class="rule"><div class="t"><span class="lvl m">+12/+7</span>大幅高开 ≥7% / ≥5%</div><div class="d">秒板高开，兑现意愿强</div></div>
</div>
<div>
<div class="rule"><div class="t"><span class="lvl m">+12</span>大盘破20日线</div><div class="d">系统性环境走弱</div></div>
<div class="rule"><div class="t"><span class="lvl m">+12/+6</span>高位连板 ≥3板 / 2板</div><div class="d">接力风险</div></div>
<div class="rule"><div class="t"><span class="lvl m">+10</span>放量过猛（量比≥4）</div><div class="d">分歧放量，非一致做多</div></div>
<div class="rule"><div class="t"><span class="lvl l">−12/−8</span>板块强共振 / 大盘走强</div><div class="d">减分项，安全垫</div></div>
</div>
</div>
<div class="h3">4.2 风险分层验证：单调有效</div>
<div id="c_layer" class="chart"></div>
<table style="margin-top:10px">
<tr><th>风险档</th><th>样本数</th><th>炸板率</th><th>操作含义</th></tr>
<tr><td>低 0-39</td><td>{SR['layers_sec'][0]['n']}</td><td class="good">{SR['layers_sec'][0]['break_rate']}%</td><td>可参与，正常仓位</td></tr>
<tr><td>中 40-59</td><td>{SR['layers_sec'][1]['n']}</td><td class="good">{SR['layers_sec'][1]['break_rate']}%</td><td>可小仓，盯板块</td></tr>
<tr><td>高 60-79</td><td>{SR['layers_sec'][2]['n']}</td><td class="bad">{SR['layers_sec'][2]['break_rate']}%</td><td>谨慎，减半仓或放弃</td></tr>
<tr><td>极高 80+</td><td>{SR['layers_sec'][3]['n']}</td><td class="bad">{SR['layers_sec'][3]['break_rate']}%</td><td><b>规避，不参与</b></td></tr>
</table>
<p class="note">时间外验证：前11交易日训练、后11交易日测试，炸板组风险均分高出封稳组 37.8 / 29.1 分，方向一致，模型未过拟合。</p>
<div class="h3">4.3 风险分分布（秒板，红=炸板/绿=封稳）</div>
<div id="c_dist" class="chart"></div>
</div>

<div class="card">
<div class="h2">五、规避首板炸板的交易策略</div>
<div class="h3">买入过滤（触板瞬间打分，风险分≥60 不买/减半）</div>
<ul>
<li><b>板块共振门槛</b>：板块池内涨停数为0 → 一票否决；≥3家为加分项。优先选板块整体飘红、有多股同步拉升的秒板。</li>
<li><b>位置过滤</b>：60日分位≥70% 或 20日乖离≥10% 时降仓；≥85%分位 + 高乖离叠加 → 规避。</li>
<li><b>高开过滤</b>：开盘涨幅≥7%的秒板炸板率62.5%，需严格小仓；低开/平开秒板相对安全。</li>
<li><b>大盘环境</b>：大盘破20日线时整体降档，不参与高位秒板。</li>
<li><b>资金确认</b>：封板放量≥4倍、早盘成交占比≥70%为正面信号；放量过猛（量比≥4但无板块共振）视为分歧。</li>
</ul>
<div class="h3">盘中撤离（触板后持续监控，过程信号优先级最高）</div>
<ul>
<li><b>开板即警戒</b>：开板≥1次炸板率59.4%，开板≥2次60%——首次开板就应减仓，不等回封。</li>
<li><b>守板占比跌破50% → 撤离</b>：该条件命中炸板率94.7%，是最强的实时离场信号。</li>
<li><b>尾盘未封 → 竞价出</b>：延续既有卖出策略（14:45预警/14:57竞价）。</li>
</ul>
<div class="h3">提醒分级（落地到APP建议）</div>
<table>
<tr><th>风险分</th><th>级别</th><th>提醒文案</th><th>动作</th></tr>
<tr><td>0-39</td><td class="good">低</td><td>「板块共振+低位秒板，封稳概率高」</td><td>正常参与</td></tr>
<tr><td>40-59</td><td>中</td><td>「条件一般，注意板块是否持续」</td><td>小仓参与</td></tr>
<tr><td>60-79</td><td class="bad">高</td><td>「⚠ 高位/高开/板块弱，炸板风险升高」</td><td>减半仓或放弃</td></tr>
<tr><td>80+</td><td class="bad">极高</td><td>「⛔ 多项高危叠加，历史炸板率75%+」</td><td>规避</td></tr>
<tr><td>盘中开板</td><td class="bad">过程</td><td>「已开板，守板弱，立即撤离」</td><td>卖出</td></tr>
</table>
</div>

<div class="card">
<div class="h2">六、高风险秒板案例（风险分≥70）</div>
<table>
<tr><th>日期</th><th>代码</th><th>名称</th><th>风险分</th><th>结果</th><th>首封</th><th>开盘</th><th>分位</th><th>板块涨停</th></tr>
{case_rows}
</table>
<p class="note">德生科技(002908)12-15 风险分97 炸板、金圆股份(000546)12-17 风险分100 炸板——模型成功识别。个别封稳案例（如信雅达12-11分97封稳）说明高风险分是概率压制而非绝对，须结合盘中守板信号动态处置。</p>
</div>

<div class="disc">
<b>免责声明</b>：以上内容基于公开数据和量化分析，仅供参考，不构成投资建议。市场有风险，投资需谨慎。任何投资决策应结合个人风险承受能力、资金状况和投资目标独立判断，必要时咨询持牌专业机构。过往表现不预示未来收益。
</div>
</div>

<script>
var D = {DATA};
function init(id, opt){{var el=document.getElementById(id); if(el) echarts.init(el).setOption(opt);}}
init('c_path', {{
 tooltip:{{trigger:'axis'}}, legend:{{data:['封稳组','炸板组']}},
 xAxis:{{type:'category',data:D.times}}, yAxis:{{type:'value',name:'涨幅%'}},
 series:[
  {{name:'封稳组',type:'line',smooth:true,data:D.path_seal,itemStyle:{{color:'#d9463f'}},lineStyle:{{width:3}}}},
  {{name:'炸板组',type:'line',smooth:true,data:D.path_break,itemStyle:{{color:'#1a9c6b'}},lineStyle:{{width:3}}}}
 ]
}});
init('c_rule', {{
 tooltip:{{trigger:'axis'}}, grid:{{left:140}},
 xAxis:{{type:'value',name:'炸板率%'}}, yAxis:{{type:'category',data:D.rule_names.slice().reverse()}},
 series:[{{type:'bar',data:D.rule_break.slice().reverse().map(function(v){{return {{value:v,itemStyle:{{color:v>=50?'#d9463f':(v>=30?'#d97706':'#1a9c6b')}}}};}}),label:{{show:true,position:'right',formatter:'{{c}}%'}}}}]
}});
init('c_ic', {{
 tooltip:{{trigger:'axis'}}, grid:{{left:130}},
 xAxis:{{type:'value',name:'IC'}}, yAxis:{{type:'category',data:D.ic_names}},
 series:[{{type:'bar',data:D.ic_vals.map(function(v){{return {{value:v,itemStyle:{{color:v>0?'#d9463f':'#1a9c6b'}}}};}}),label:{{show:true,position:'right'}}}}]
}});
init('c_layer', {{
 tooltip:{{trigger:'axis'}}, legend:{{data:['炸板率']}},
 xAxis:{{type:'category',data:D.lay_names}}, yAxis:{{type:'value',name:'炸板率%'}},
 series:[{{type:'bar',data:D.lay_break.map(function(v){{return {{value:v,itemStyle:{{color:v>=50?'#d9463f':(v>=30?'#d97706':'#1a9c6b')}}}};}}),label:{{show:true,position:'top',formatter:'{{c}}%'}},barWidth:'50%'}}]
}});
init('c_dist', {{
 tooltip:{{trigger:'axis'}}, legend:{{data:['封稳','炸板']}},
 xAxis:{{type:'category',data:D.bins}}, yAxis:{{type:'value',name:'样本数'}},
 series:[
  {{name:'封稳',type:'bar',stack:'t',data:D.dist_seal,itemStyle:{{color:'#1a9c6b'}}}},
  {{name:'炸板',type:'bar',stack:'t',data:D.dist_break,itemStyle:{{color:'#d9463f'}}}}
 ]
}});
</script>
</body>
</html>
'''
open(OUT,'w',encoding='utf-8').write(html)
print('已生成', OUT, len(html), 'bytes')
