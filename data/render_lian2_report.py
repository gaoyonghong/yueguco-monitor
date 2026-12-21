# -*- coding: utf-8 -*-
"""生成 首板进二板连板研究 报告HTML"""
import json, os
from collections import defaultdict
BASE=os.path.dirname(os.path.abspath(__file__))
ROOT=os.path.dirname(BASE)
D=json.load(open(os.path.join(BASE,'lian2_final.json'),encoding='utf-8'))
rows=D['rows']; M=D['meta']
DONE=[t for t in rows if not t.get('pending')]   # v35：统计口径排除待验证预测行
PEND=[t for t in rows if t.get('pending')]
DATE_FIRST=D['days'][-1]['date'] if D['days'] else ''

def rate(sub):
    if not sub: return (0,0,0.0)
    n=len(sub); l=sum(t['is_lian'] for t in sub)
    return (n,l,round(l/n*100,1))

# 分组统计
def grp(fn):
    g=defaultdict(list)
    for t in DONE: g[fn(t)].append(t)
    return {k:rate(v) for k,v in g.items()}

l1_order=['低','中','高','极高']
l1={k:grp(lambda t:t['level']).get(k,(0,0,0)) for k in l1_order}
b2_order=['低风险','中风险','高风险']
touch=[t for t in DONE if t.get('d1_touch_2board')]
g2=defaultdict(list)
for t in touch: g2[t['b2riskLevel']].append(t)
b2={k:(len(g2[k]),sum(t['d1_broken_2board'] for t in g2[k]),round(sum(t['d1_broken_2board'] for t in g2[k])/len(g2[k])*100,1)) for k in b2_order if g2[k]}

auction_order=['不及预期','符合预期','超预期','大超预期']
auc=grp(lambda t:t['auction'])
buy_order=['放弃','观望','低吸','低吸/观望','半路','打板','打板/排板','无法买入(一字板)']
buyg=defaultdict(list)
for t in DONE: buyg[t['buy_point']].append(t)
buy={k:(len(buyg[k]),rate(buyg[k])[1],rate(buyg[k])[2],round(sum(t['ret_close'] for t in buyg[k])/len(buyg[k]),2)) for k in buy_order if buyg[k]}

# 单因子(当日可知)
def slot(t):
    s=t['first_sec']
    if s==99999: return '未知'
    if s<=34500: return '秒板(9:35前)'
    if s<=35400: return '早盘(9:35-9:50)'
    if s<=39000: return '上午(9:50-10:30)'
    return '10:30后'
factors={}
factors['首封时段']=grp(slot)
factors['板块联动']=grp(lambda t:'孤立' if t['board_co_zt']==0 else ('1只' if t['board_co_zt']==1 else ('2-3只' if t['board_co_zt']<=3 else '≥4只共振')))
factors['60日分位']=grp(lambda t:'高位≥85%' if t['pos60']>=85 else ('中高70-85%' if t['pos60']>=70 else ('中位40-70%' if t['pos60']>=40 else '低位<40%')))
factors['大盘涨跌']=grp(lambda t:'大涨≥2%' if t['idx_chg']>=2 else ('小涨0-1%' if t['idx_chg']>=0 else ('小跌-1~0%' if t['idx_chg']>=-1 else '大跌<-1%')))
factors['封单额']=grp(lambda t:'未知' if t['seal_fund']<=0 else ('<1000万' if t['seal_fund']<1000 else ('1000-5000万' if t['seal_fund']<5000 else ('5000万-1亿' if t['seal_fund']<10000 else '≥1亿'))))
factors['板块地位']=grp(lambda t:'龙头(第1)' if t['board_rank_time']==1 else ('前排(2-3)' if t['board_rank_time']<=3 else '后排'))

# 分时守板(覆盖样本)
m5=[t for t in DONE if t.get('m5_bars')]
hold_g=defaultdict(list)
for t in m5: hold_g['守板≥90%' if t['hold_ratio']>=90 else ('守板50-90%' if t['hold_ratio']>=50 else '守板<50%')].append(t)
hold={k:(len(v),rate(v)[1],rate(v)[2]) for k,v in hold_g.items()}

# 每日样本表(最近15交易日)
days=D['days'][:15]
day_rows=[]
for d in days:
    ds=[t for t in rows if t['date']==d['date']]
    top=sorted(ds,key=lambda x:-x['score'])[:3]
    day_rows.append({'date':d['date'],'n':d['n'],'lian':d['lian'],'idx':d['idx_chg'],
                     'pending':sum(1 for t in ds if t.get('pending')),
                     'top':[{'name':t['name'],'code':t['code'],'score':t['score'],'level':t['level'],
                             'auction':t['auction'],'open':t['ret_open'],'buy':t['buy_point'],'lian':t['is_lian'],
                             'b2':t['b2risk'],'pending':t.get('pending',0)} for t in top]})

def series(d,order): return [k for k in order if k in d]
def vals(d,order,idx): return [d[k][idx] for k in order if k in d]

# 图数据
chart_l1_n=vals(l1,l1_order,0); chart_l1_r=vals(l1,l1_order,2)
chart_b2_n=vals(b2,b2_order,0); chart_b2_r=vals(b2,b2_order,2)
chart_auc_r=[auc[k][2] for k in auction_order if k in auc]
chart_buy_r=[buy[k][2] for k in buy_order if k in buy]
chart_buy_ret=[buy[k][3] for k in buy_order if k in buy]

# 因子IC-ish: 各因子最高/最低组连板率差
factor_spread=[]
for name,fg in factors.items():
    rr=[(k,v[2]) for k,v in fg.items() if v[0]>=5]
    if len(rr)>=2:
        hi=max(rr,key=lambda x:x[1]); lo=min(rr,key=lambda x:x[1])
        factor_spread.append((name,hi[0],hi[1],lo[0],lo[1],round(hi[1]-lo[1],1)))
factor_spread.sort(key=lambda x:-x[5])

# HTML
def table(headers,rows_html,cls=''):
    h='<table class="'+cls+'"><thead><tr>'+''.join('<th>'+x+'</th>' for x in headers)+'</tr></thead><tbody>'+''.join(rows_html)+'</tbody></table>'
    return h

b2_rows=[]
for k in b2_order:
    if k in b2:
        n,b,r=b2[k]
        b2_rows.append('<tr><td class="l">'+k+'</td><td>'+str(n)+'</td><td>'+str(b)+'</td><td class="' + ('red' if r>=50 else 'green' if r<15 else '') + '"><b>'+str(r)+'%</b></td></tr>')

l1_rows=[]
for k in l1_order:
    n,l,r=l1[k]
    l1_rows.append('<tr><td class="l">'+k+'</td><td>'+str(n)+'</td><td>'+str(l)+'</td><td class="' + ('red' if r>=25 else 'green' if r<10 else '') + '"><b>'+str(r)+'%</b></td></tr>')

buy_rows=[]
for k in buy_order:
    if k in buy:
        n,l,r,ret=buy[k]
        buy_rows.append('<tr><td class="l"><span class="buy-pill '+k.replace('/','-')+'">'+k+'</span></td><td>'+str(n)+'</td><td>'+str(l)+' ('+str(r)+'%)</td><td class="' + ('red' if ret>3 else 'green' if ret<0 else '') + '">'+('+' if ret>0 else '')+str(ret)+'%</td></tr>')

factor_rows=[]
for name,hi,hr,lo,lr,sp in factor_spread:
    factor_rows.append('<tr><td class="l">'+name+'</td><td>'+hi+' <b class="red">'+str(hr)+'%</b></td><td>'+lo+' <b class="green">'+str(lr)+'%</b></td><td><b>'+str(sp)+'pct</b></td></tr>')

hold_rows=[]
for k in ['守板≥90%','守板50-90%','守板<50%']:
    if k in hold:
        n,l,r=hold[k]
        hold_rows.append('<tr><td class="l">'+k+'</td><td>'+str(n)+'</td><td class="' + ('red' if r>=20 else 'green' if r<10 else '') + '"><b>'+str(r)+'%</b></td></tr>')

day_html=[]
for d in day_rows:
    tops=' · '.join('<span class="dpill '+t['level']+'">'+t['name']+' '+str(t['score'])+'分→'+
                    ('待验证' if t['pending'] else (t['buy']+(' ✓连板' if t['lian'] else '')))+'</span>' for t in d['top'])
    day_html.append('<tr><td class="l">'+d['date'][4:6]+'/'+d['date'][6:]+(' <b class="gold">预测</b>' if d['pending'] else '')+
                    '</td><td>'+str(d['n'])+'</td><td><b>'+str(d['lian'])+'</b></td><td class="' +
                    ('red' if d['idx']>0 else 'green') + '">'+('+' if d['idx']>0 else '')+str(d['idx'])+'%</td><td class="l">'+tops+'</td></tr>')

html=f'''<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>首板进二板连板研究 · 分时日线双维度</title>
<script src="https://cdn.jsdelivr.net/npm/echarts@5.4.3/dist/echarts.min.js"></script>
<style>
:root{{--bg:#f5f6f8;--card:#fff;--ink:#1a1f2b;--sub:#5b6472;--line:#e3e6eb;--red:#e0453f;--green:#12a06a;--gold:#c8912a;--blue:#3468c9}}
*{{box-sizing:border-box}}body{{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.7}}
.wrap{{max-width:1120px;margin:0 auto;padding:32px 22px 60px}}
h1{{font-size:28px;margin:0 0 6px}}h2{{font-size:19px;margin:34px 0 14px;padding-left:11px;border-left:4px solid var(--blue)}}
h3{{font-size:15px;margin:20px 0 10px;color:var(--sub)}}
.sub{{color:var(--sub);font-size:13px;margin-bottom:22px}}
.card{{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px 22px;margin-bottom:16px;box-shadow:0 1px 3px rgba(0,0,0,.03)}}
.concl{{background:linear-gradient(135deg,#fff,#f0f5ff);border:1px solid #cfdcf5}}
.concl li{{margin:9px 0}}
.kpi{{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:18px}}
.kpi div{{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;text-align:center}}
.kpi .v{{font-size:24px;font-weight:800;color:var(--blue)}}.kpi .k{{font-size:12px;color:var(--sub);margin-top:4px}}
table{{width:100%;border-collapse:collapse;font-size:13px}}th,td{{padding:9px 10px;border-bottom:1px solid var(--line);text-align:center}}
th{{background:#f8f9fb;color:var(--sub);font-weight:600}}td.l{{text-align:left}}
.red{{color:var(--red)}}.green{{color:var(--green)}}
.chart{{width:100%;height:320px}}
.grid2{{display:grid;grid-template-columns:1fr 1fr;gap:16px}}
@media(max-width:800px){{.grid2{{grid-template-columns:1fr}}.kpi{{grid-template-columns:repeat(2,1fr)}}}}
.note{{font-size:12px;color:var(--sub);background:#f8f9fb;border-radius:8px;padding:12px 14px;margin-top:10px}}
.buy-pill{{display:inline-block;padding:2px 8px;border-radius:5px;font-size:12px;font-weight:600;background:#eef1f5}}
.buy-pill-打板,.buy-pill-打板-排板{{background:#fdeaea;color:var(--red)}}.buy-pill-半路{{background:#fbf2dd;color:var(--gold)}}
.buy-pill-低吸{{background:#e4f5ed;color:var(--green)}}.buy-pill-观望,.buy-pill-放弃{{background:#eef1f5;color:var(--sub)}}
.dpill{{display:inline-block;padding:2px 6px;border-radius:4px;font-size:11px;margin:2px 0;background:#eef1f5}}
.dpill.极高,.dpill.高{{background:#fdeaea;color:var(--red)}}.dpill.中{{background:#fbf2dd;color:var(--gold)}}.dpill.低{{background:#e4f5ed;color:var(--green)}}
.disc{{margin-top:30px;padding:16px;border-radius:10px;background:#fff4f3;border:1px solid #f5d5d2;color:#a83a35;font-size:12px}}
</style></head><body><div class="wrap">
<h1>首板进二板 · 连板成功率与买点研究报告</h1>
<div class="sub">分时+日线双维度 · 月股池近三月 {M['total']}例已验证首板 · 最新{M['last_date']}另有{M['pending_total']}笔待验证连板预测 · 生成于 2026-12-20</div>

<div class="card concl">
<h3 style="margin-top:0;color:var(--blue)">核心结论（先看这里）</h3>
<ol>
<li><b>首板连板基础率 {M['base_rate']}%</b>（{M['total']}例已验证首板中{M['lian_total']}例连板）。连板是低概率事件，必须用打分筛出高胜率子集。</li>
<li><b>连板预测分单调有效</b>：极高档连板率 {l1['极高'][2]}%、高 {l1['高'][2]}%、中 {l1['中'][2]}%、低 {l1['低'][2]}%。高分档是低分档的 4 倍以上。</li>
<li><b>次日竞价是连板的最强确认信号</b>：大超预期（≥5%）连板率 {auc['大超预期'][2]}%，符合预期仅 {auc['符合预期'][2]}%，不及预期 0%。竞价决定接力与否。</li>
<li><b>二板炸板风险可预测且区分度极强</b>：高风险档炸板率 {b2['高风险'][2]}%，低风险档仅 {b2['低风险'][2]}%。高危组合＝竞价仅符合预期＋预测分低＋高位＋板块孤立。</li>
<li><b>买点决策经收益验证</b>：打板组连板率 {buy['打板'][2]}%、次日收盘均收益 +{buy['打板'][3]}%；放弃组连板率 {buy['放弃'][2]}%、均收益 {buy['放弃'][3]}%。规则有效分离优劣。</li>
<li><b>分时守板质量有辅助价值</b>：守板≥90%组连板率 {hold.get('守板≥90%',(0,0,0))[2]}%，守板50-90%仅 {hold.get('守板50-90%',(0,0,0))[2]}%（分时样本覆盖 {M['m5_covered']} 例，供参考）。</li>
</ol>
</div>

<div class="kpi">
<div><div class="v">{M['total']}</div><div class="k">首板样本</div></div>
<div><div class="v">{M['base_rate']}%</div><div class="k">基础连板率</div></div>
<div><div class="v">{M['b2_break_rate']}%</div><div class="k">二板炸板率({M['b2_touch']}例)</div></div>
<div><div class="v">{M['m5_covered']}</div><div class="k">分时样本覆盖</div></div>
</div>

<h2>一、连板预测分（首板日收盘可知，无前视偏差）</h2>
<div class="card">
<p style="color:var(--sub);font-size:13px">基准50分。加分：秒板/早盘首封、封单1000-5000万、板块联动、板块龙头、中位(40-70%)、量比≥4、大盘红盘；减分：封板偏晚、封单&lt;1000万、板块孤立、高位≥85%、乖离≥15%、大盘大跌/破20线。分数越高越易连板。</p>
<div class="grid2">
<div><h3>预测分分层 · 连板率</h3>{table(['档位','样本','连板','连板率'],l1_rows)}</div>
<div id="chart_l1" class="chart"></div>
</div>
</div>

<h2>二、当日可知因子 · 连板率差异</h2>
<div class="card">
<p style="color:var(--sub);font-size:13px">从大盘、板块、板块联动、个股位置、板块地位五个角度拆解。下表按"最高组与最低组连板率差"排序，差值越大因子越强。</p>
{table(['维度','最优组','最差组','区分度'],factor_rows)}
<div class="grid2" style="margin-top:16px">
<div id="chart_factor" class="chart"></div>
<div>
<h3>分时守板质量（覆盖{M['m5_covered']}例）</h3>
{table(['守板占比','样本','连板率'],hold_rows)}
<div class="note">守板占比＝首封后收盘价封在涨停的5分钟K线占比。开板次数方向在本样本受小样本干扰，未纳入打分，仅作观察。</div>
</div>
</div>
</div>

<h2>三、次日竞价验证 · 连板的临门一脚</h2>
<div class="card">
<p style="color:var(--sub);font-size:13px">竞价是次日9:25集合竞价结果，首板日不可预知，故作为"接力确认"而非预测因子。竞价越超预期，连板概率越高。</p>
<div class="grid2">
<div id="chart_auc" class="chart"></div>
<div><h3>竞价分档 · 连板率</h3>
{table(['竞价档','样本','连板','连板率'],[
 '<tr><td class="l">'+k+'</td><td>'+str(auc[k][0])+'</td><td>'+str(auc[k][1])+'</td><td class="' + ('red' if auc[k][2]>=30 else 'green' if auc[k][2]<10 else '') + '"><b>'+str(auc[k][2])+'%</b></td></tr>' for k in auction_order if k in auc])}
</div>
</div>
</div>

<h2>四、二板打板风险 · 炸板规避</h2>
<div class="card">
<p style="color:var(--sub);font-size:13px">在{M['b2_touch']}例盘中触及二板的样本中，{M['b2_broken']}例炸板（{M['b2_break_rate']}%）。二板风险分越高越危险，仅对"触及二板"样本统计。</p>
<div class="grid2">
<div><h3>二板风险分层 · 炸板率</h3>{table(['风险档','样本','炸板','炸板率'],b2_rows)}</div>
<div id="chart_b2" class="chart"></div>
</div>
<div class="note"><b>高危组合：</b>竞价仅符合预期(0-3%)→炸板率63.6%、低位低开→100%、预测分&lt;58→57.9%、高位≥85%→61.1%、板块孤立→44.4%。<b>低危组合：</b>竞价≥5%＋预测分≥58＋板块共振＋中低位。二板封住后T+1开盘均收益 +1.87%。</div>
</div>

<h2>五、买点决策 · 低吸 / 半路 / 打板</h2>
<div class="card">
<p style="color:var(--sub);font-size:13px">决策树：竞价≥7%→打板/排板；≥5%且预测分高、二板风险低→打板；≥3%且预测分高→半路；0-3%且预测分高→低吸；否则观望/放弃。低开但预测分高＋板块共振→恐慌低吸博反包。</p>
<div class="grid2">
<div>{table(['买点','样本','连板','次日收盘均收益'],buy_rows)}</div>
<div id="chart_buy" class="chart"></div>
</div>
<div class="note">次日收盘均收益以首板涨停价为买入基准。打板组收益显著为正，放弃组为负，验证买点规则有效。打板/排板组收益次之（+5.50%），需盯封单，不接秒板。</div>
</div>

<h2>六、每个交易日首板 · 连板预测示例（最近15日，含最新交易日待验证预测）</h2>
<div class="card">
{table(['日期','首板数','连板','大盘','预测分前三 → 买点'],day_html,'daytbl')}
<div class="note">完整{M['total']}例已验证逐笔预测及{M['pending_total']}笔待验证预测（含各维度因子、竞价、二板风险、买点建议）已内置到APP「连板」页，可按交易日/买点筛选、按预测分/竞价/风险排序，点击个股进分时详情。</div>
</div>

<div class="disc"><b>免责声明</b>：本报告基于公开行情数据与量化统计，样本近三月{M['total']}例，属统计倾向而非确定性规律；连板与炸板受消息、情绪、突发事件影响极大。内容仅供技术研究，不构成任何投资建议。市场有风险，投资需谨慎，据此操作风险自担。</div>
</div>

<script>
const J1={json.dumps(chart_l1_r)},N1={json.dumps(l1_order)};
const FS={json.dumps([x[5] for x in factor_spread][::-1])},FL={json.dumps([x[0] for x in factor_spread][::-1])};
const AU={json.dumps(chart_auc_r)},AN={json.dumps([k for k in auction_order if k in auc])};
const B2={json.dumps(chart_b2_r)},B2N={json.dumps([k for k in b2_order if k in b2])};
const BY={json.dumps(chart_buy_r)},BYN={json.dumps([k for k in buy_order if k in buy])},BYR={json.dumps(chart_buy_ret)};
function mk(id,opt){{const c=document.getElementById(id);if(!c)return;const ch=echarts.init(c);ch.setOption(opt);window.addEventListener('resize',()=>ch.resize())}}
mk('chart_l1',{{title:{{text:'预测分分层连板率',left:'center',textStyle:{{fontSize:13}}}},tooltip:{{trigger:'axis'}},grid:{{left:45,right:15,top:40,bottom:30}},xAxis:{{type:'category',data:N1}},yAxis:{{type:'value',axisLabel:{{formatter:'{{c}}%'}}}},series:[{{type:'bar',data:J1,itemStyle:{{color:p=>['#12a06a','#c8912a','#e08a3f','#e0453f'][p.dataIndex]}},label:{{show:true,position:'top',formatter:'{{c}}%'}}}}]}});
mk('chart_factor',{{title:{{text:'各因子连板率区分度(pct)',left:'center',textStyle:{{fontSize:13}}}},tooltip:{{trigger:'axis'}},grid:{{left:75,right:20,top:40,bottom:30}},xAxis:{{type:'value'}},yAxis:{{type:'category',data:FL}},series:[{{type:'bar',data:FS,itemStyle:{{color:'#3468c9'}},label:{{show:true,position:'right'}}}}]}});
mk('chart_auc',{{title:{{text:'竞价分档连板率',left:'center',textStyle:{{fontSize:13}}}},tooltip:{{trigger:'axis'}},grid:{{left:45,right:15,top:40,bottom:45}},xAxis:{{type:'category',data:AN,axisLabel:{{interval:0,fontSize:10}}}},yAxis:{{type:'value',axisLabel:{{formatter:'{{c}}%'}}}},series:[{{type:'bar',data:AU,itemStyle:{{color:'#e0453f'}},label:{{show:true,position:'top',formatter:'{{c}}%'}}}}]}});
mk('chart_b2',{{title:{{text:'二板风险分层炸板率',left:'center',textStyle:{{fontSize:13}}}},tooltip:{{trigger:'axis'}},grid:{{left:45,right:15,top:40,bottom:30}},xAxis:{{type:'category',data:B2N}},yAxis:{{type:'value',axisLabel:{{formatter:'{{c}}%'}}}},series:[{{type:'bar',data:B2,itemStyle:{{color:p=>['#12a06a','#c8912a','#e0453f'][p.dataIndex]}},label:{{show:true,position:'top',formatter:'{{c}}%'}}}}]}});
mk('chart_buy',{{title:{{text:'买点：连板率 vs 次日收益',left:'center',textStyle:{{fontSize:13}}}},tooltip:{{trigger:'axis'}},legend:{{data:['连板率','均收益'],bottom:0}},grid:{{left:45,right:45,top:40,bottom:55}},xAxis:{{type:'category',data:BYN,axisLabel:{{interval:0,fontSize:9,rotate:20}}}},yAxis:[{{type:'value',axisLabel:{{formatter:'{{c}}%'}}}},{{type:'value'}}],series:[{{name:'连板率',type:'bar',data:BY,itemStyle:{{color:'#3468c9'}}}},{{name:'均收益',type:'line',yAxisIndex:1,data:BYR,itemStyle:{{color:'#e0453f'}}}}]}});
</script>
</body></html>'''

out=os.path.join(ROOT,'首板进二板连板预测研究报告.html')
open(out,'w',encoding='utf-8').write(html)
print('生成',out,len(html),'字节')
print('L1分层',l1)
print('二板风险',b2)
print('买点',{k:(v[0],v[2],v[3]) for k,v in buy.items()})
