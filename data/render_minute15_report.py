# -*- coding: utf-8 -*-
"""生成15分钟分时策略研究报告HTML + Excel"""
import json, os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment

BASE=os.path.dirname(os.path.abspath(__file__))
ROOT=os.path.dirname(BASE)
D=json.load(open(os.path.join(BASE,'minute15_final_result.json'),encoding='utf-8'))
OPT2=json.load(open(os.path.join(BASE,'minute15_optimize2_result.json'),encoding='utf-8'))
D['all_ranking']=OPT2['all_ranking']
D['bucket_best']=OPT2['bucket_best']
R=D['recommend']; META=D['meta']; DETAIL=R['detail']
ORD=['低开','平开','2-4%','4-6%','>=6%']

up=Font(color='FFc62828');down=Font(color='FF2e7d32')

# ======== Excel ========
wb=Workbook();ws=wb.active;ws.title='逐笔明细'
h=['日期','T+1日期','排名','代码','名称','首封时段','买入价','涨停幅度','高开档位',
   '开盘收益%','日内最高%','最高时刻','日内最低%','收盘收益%','推荐规则',
   '推荐收益(乐观)%','推荐收益(中性)%','推荐收益(悲观)%','开盘卖%','收盘卖%',
   '连板','大盘站线','联动数']
ws.append(h)
for c in range(1,len(h)+1):
    ws.cell(1,c).font=Font(bold=True,color='FFFFFFFF');ws.cell(1,c).fill=PatternFill('solid',fgColor='FF1a4d7a');ws.cell(1,c).alignment=Alignment(horizontal='center')
for d in DETAIL:
    dt=d['date'];ds=f'{dt[:4]}-{dt[4:6]}-{dt[6:]}' if len(dt)==8 else dt
    ws.append([ds,d['t1'],d['rank'],d['code'],d['name'],d['slot'],d['buy'],d['limit'],d['bucket'],
        d['open'],d['high'],d['high_time'],d['low'],d['close'],d['rule'],
        d['final_trigger'],d['final_mid'],d['final_close'],d['open_sell'],d['close_sell'],
        '连板' if d['is_lian'] else '','站上' if d['idx_above_ma20'] else '跌破',d['day_lian_count']])
    rr=ws.max_row
    for col in (10,11,13,14,16,17,18,19,20):
        v=ws.cell(rr,col).value
        if isinstance(v,(int,float)):ws.cell(rr,col).font=up if v>0 else (down if v<0 else Font())

ws2=wb.create_sheet('规则排名')
ws2.append(['卖出规则','样本数','平均收益%','胜率%','总收益%'])
for c in range(1,6):
    ws2.cell(1,c).font=Font(bold=True,color='FFFFFFFF');ws2.cell(1,c).fill=PatternFill('solid',fgColor='FF1a4d7a')
for x in json.load(open(os.path.join(BASE,'minute15_optimize2_result.json'),encoding='utf-8'))['all_ranking']:
    ws2.append([x['name'],x['n'],x['avg'],x['win_rate'],x['total']])

ws3=wb.create_sheet('分档最优')
ws3.append(['高开档位','样本数','开盘卖%','收盘卖%','最优可执行规则','最优收益%','胜率%'])
for c in range(1,8):
    ws3.cell(1,c).font=Font(bold=True,color='FFFFFFFF');ws3.cell(1,c).fill=PatternFill('solid',fgColor='FF1a4d7a')
opt2=OPT2
for b in ORD:
    x=opt2['bucket_best'].get(b)
    if not x:continue
    top=[t for t in x['ranking'] if '上限' not in t['name']]
    best=top[0] if top else x['ranking'][0]
    ws3.append([b,x['n'],x['open']['avg'],x['close']['avg'],best['name'],best['avg'],best['win_rate']])

ws4=wb.create_sheet('研究说明')
for row in [
 ['项目','说明'],
 ['研究区间',f"{META['start']} ~ {META['end']}（近三个月）"],
 ['样本',f"{META['n']}笔月股池每日首封前两只首板,涨停价买入"],
 ['数据源',META['data']],
 ['收益基准','相对涨停买入价'],
 ['推荐策略',R['desc']],
 ['核心发现','T+1高点89-100%出现在10:30前;平均从高点回落4.6-6.8%;持有到收盘最差'],
 ['执行假设','中性=触发价与当根收盘价均值;乐观=触发价;悲观=收盘价'],
 ['数据限制',META['limit']],
 ['免责声明','技术研究,非投资建议;市场有风险'],
]:ws4.append(row)
for c in range(1,3):
    ws4.cell(1,c).font=Font(bold=True,color='FFFFFFFF');ws4.cell(1,c).fill=PatternFill('solid',fgColor='FF1a4d7a')

xlsx=os.path.join(ROOT,'分时策略_近三月月股池首板_明细.xlsx')
wb.save(xlsx);print('[OK] Excel:',xlsx)

# ======== HTML ========
def cls(v):return 'up' if v>0 else ('down' if v<0 else '')
def sg(v,s='%'):return ('+' if v>0 else '')+f'{v}{s}'

def kpi(label,val,sub,color=''):
    return f'<div class="kpi"><div class="ks">{label}</div><div class="kn {color}">{val}</div><div class="kf">{sub}</div></div>'

def rule_rank_table():
    s='<table><tr><th class="l">卖出规则</th><th>样本</th><th>平均收益</th><th>胜率</th><th>总收益</th></tr>'
    for x in D['all_ranking'][:14]:
        c='g' if '上限' in x['name'] else ''
        s+=f'<tr class="{c}"><td class="l">{x["name"]}</td><td>{x["n"]}</td><td class="{cls(x["avg"])}"><b>{sg(x["avg"])}</b></td><td>{x["win_rate"]}%</td><td class="{cls(x["total"])}">{sg(x["total"])}</td></tr>'
    return s+'</table>'

def bucket_best_table():
    s='<table><tr><th class="l">高开档位</th><th>笔数</th><th>开盘卖</th><th>收盘卖</th><th class="l">最优可执行规则</th><th>收益</th><th>胜率</th></tr>'
    for b in ORD:
        x=opt2['bucket_best'].get(b)
        if not x:continue
        top=[t for t in x['ranking'] if '上限' not in t['name']]
        best=top[0] if top else x['ranking'][0]
        s+=(f'<tr><td class="l"><b>{b}</b></td><td>{x["n"]}</td>'
            f'<td class="{cls(x["open"]["avg"])}">{sg(x["open"]["avg"])}</td>'
            f'<td class="{cls(x["close"]["avg"])}">{sg(x["close"]["avg"])}</td>'
            f'<td class="l">{best["name"]}</td><td class="{cls(best["avg"])}"><b>{sg(best["avg"])}</b></td><td>{best["win_rate"]}%</td></tr>')
    return s+'</table>'

def bucket_final_table():
    s='<table><tr><th class="l">高开档位</th><th>笔数</th><th>推荐策略</th><th>开盘卖</th><th>收盘卖</th><th>推荐规则</th></tr>'
    rule_map={'低开':'低开竞价卖','平开':'移动止盈0.5%','2-4%':'移动止盈0.5%','4-6%':'移动止盈0.5%','>=6%':'开盘价卖'}
    for b in ORD:
        x=D['bucket_final'][b]
        s+=(f'<tr><td class="l"><b>{b}</b></td><td>{x["n"]}</td>'
            f'<td class="{cls(x["final"]["avg"])}"><b>{sg(x["final"]["avg"])}</b></td>'
            f'<td class="{cls(x["open"]["avg"])}">{sg(x["open"]["avg"])}</td>'
            f'<td class="{cls(x["close"]["avg"])}">{sg(x["close"]["avg"])}</td>'
            f'<td class="l">{rule_map[b]}</td></tr>')
    return s+'</table>'

def seg_table():
    s='<table><tr><th class="l">区段</th><th>笔数</th><th>推荐策略(中性)</th><th>开盘卖</th><th>结论</th></tr>'
    seg=R['by_exec']['seg']
    for tag in ['前半','后半']:
        x=seg[tag]
        win='跑赢' if x['combo']['avg']>x['open']['avg'] else '略输'
        s+=(f'<tr><td class="l">{tag}段 {x["range"][0]}~{x["range"][1]}</td><td>{x["n"]}</td>'
            f'<td class="{cls(x["combo"]["avg"])}"><b>{sg(x["combo"]["avg"])}</b></td>'
            f'<td class="{cls(x["open"]["avg"])}">{sg(x["open"]["avg"])}</td><td>{win}开盘卖</td></tr>')
    return s+'</table>'

def exec_table():
    s='<table><tr><th class="l">执行价假设</th><th>平均收益</th><th>胜率</th><th>总收益</th><th class="l">含义</th></tr>'
    labels={'trigger':('+3.18%','乐观','盘中精确卖在峰值回落0.5%的位置'),
            'mid':('+2.19%','中性(推荐)','触发价与该15分钟根收盘价取均值'),
            'close':('+1.21%','悲观','按该15分钟根收盘价成交')}
    for k,label in [('trigger','乐观'),('mid','中性(主)'),('close','悲观')]:
        v=R['by_exec'][k]
        s+=(f'<tr><td class="l">{label}</td><td class="{cls(v["avg"])}"><b>{sg(v["avg"])}</b></td>'
            f'<td>{v["win_rate"]}%</td><td class="{cls(v["total"])}">{sg(v["total"])}</td>'
            f'<td class="l">{labels[k][2]}</td></tr>')
    return s+'</table>'

def path_table():
    s='<table><tr><th class="l">高开档位</th><th>笔数</th><th>平均最高</th><th>平均收盘</th><th>高点回落</th><th>高点早盘占比</th></tr>'
    import statistics
    for b in ORD:
        sub=[x for x in D['samples'] if x['bucket']==b]
        if not sub:continue
        hs=[max(y['h'] for y in x['bars']) for x in sub]
        cs=[x['bars'][-1]['c'] for x in sub]
        fb=[x['bars'][-1]['c']-max(y['h'] for y in x['bars']) for x in sub]
        et=sum(1 for x in sub if x['bars'][max(range(len(x['bars'])),key=lambda i:x['bars'][i]['h'])]['t']<'10:30')/len(sub)*100
        s+=(f'<tr><td class="l"><b>{b}</b></td><td>{len(sub)}</td>'
            f'<td class="up">{sg(round(statistics.mean(hs),2))}</td>'
            f'<td class="{cls(round(statistics.mean(cs),2))}">{sg(round(statistics.mean(cs),2))}</td>'
            f'<td class="down">{sg(round(statistics.mean(fb),2))}</td><td>{et:.0f}%</td></tr>')
    return s+'</table>'

html=f'''<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>分时策略研究 · 近三月月股池首板</title>
<style>
:root{{--up:#c62828;--down:#2e7d32;--ink:#1a2330;--sub:#5a6675;--line:#e3e8ee;--bg:#f5f7fa;--card:#fff;--accent:#1a4d7a;--gold:#b8860b;}}
*{{box-sizing:border-box;}}
body{{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;line-height:1.75;font-size:15px;}}
.wrap{{max-width:1140px;margin:0 auto;padding:32px 22px 80px;}}
header.hero{{background:linear-gradient(135deg,#15324f 0%,#245b86 100%);color:#fff;border-radius:16px;padding:36px 42px;margin-bottom:24px;box-shadow:0 8px 28px rgba(20,50,80,.22);}}
header.hero h1{{margin:0 0 10px;font-size:27px;}}
header.hero .meta{{opacity:.9;font-size:14px;}}
header.hero .badge{{display:inline-block;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.3);padding:4px 12px;border-radius:20px;font-size:12px;margin:14px 8px 0 0;}}
.card{{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:24px 28px;margin-bottom:20px;box-shadow:0 2px 10px rgba(30,50,70,.04);}}
h2{{font-size:20px;margin:0 0 16px;padding-left:12px;border-left:4px solid var(--accent);color:#12243a;}}
h3{{font-size:16px;margin:18px 0 8px;color:#1a3a5c;}}
.tldr{{background:linear-gradient(180deg,#fffdf6,#fff9ea);border:1px solid #f0dfae;}}
.tldr .verdict{{font-size:15.5px;font-weight:600;color:#6b4e05;line-height:1.95;}}
.kpi-grid{{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:16px 0;}}
.kpi{{background:#fff;border:1px solid var(--line);border-radius:12px;padding:15px 13px;text-align:center;}}
.ks{{font-size:12.5px;color:var(--sub);}}.kn{{font-size:25px;font-weight:700;line-height:1.3;}}.kf{{font-size:11.5px;color:var(--sub);}}
table{{width:100%;border-collapse:collapse;margin:10px 0;font-size:13.3px;}}
th,td{{padding:8px 7px;text-align:center;border-bottom:1px solid var(--line);}}
th{{background:#eef3f8;color:#26415c;font-weight:600;}}
td.l,th.l{{text-align:left;}}
tr.g td{{background:#f7f9fb;color:#8895a5;}}
.up{{color:var(--up);}}.down{{color:var(--down);}}
.warn{{background:#fff6f5;border:1px solid #f4cfca;border-radius:10px;padding:13px 18px;color:#7a2b22;font-size:13.5px;}}
.insight{{background:#f4f9ff;border:1px solid #cfe0f0;border-radius:10px;padding:13px 18px;color:#12405f;font-size:14px;}}
ul{{margin:8px 0;padding-left:22px;}}li{{margin:5px 0;}}
.rec{{background:linear-gradient(135deg,#eef7f0,#e3f2e8);border:1px solid #b8ddc4;border-radius:12px;padding:18px 22px;margin:14px 0;}}
.rec .big{{font-size:18px;font-weight:700;color:#1b5e34;}}
.foot{{text-align:center;color:#98a2ae;font-size:12px;margin-top:30px;line-height:1.9;}}
code{{background:#eef3f8;padding:1px 5px;border-radius:4px;font-size:12px;}}
</style></head><body><div class="wrap">
<header class="hero">
 <h1>分时策略研究 · 近三月月股池首板</h1>
 <div class="meta">月股池每日首封最早前两只首板 · 涨停价买入 · {META['start']} ~ {META['end']} · {META['n']}笔 / 69条T+1分时路径</div>
 <div><span class="badge">15分钟分时(新浪)</span><span class="badge">69笔近三月样本</span><span class="badge">多规则穷举</span><span class="badge">执行假设敏感性</span></div>
</header>

<div class="card tldr"><h2>核心结论</h2>
 <div class="verdict">
 用近三月69笔首板的T+1日15分钟分时路径穷举20+种卖出规则，最优结构是
 <b>「按高开档位组合」：低开竞价卖 / 平开~6%移动止盈回落0.5% / 高开≥6%开盘卖</b>。<br><br>
 中性执行假设下组合收益 <span class="up"><b>+2.19%</b></span>（胜率55.1%），
 高于「一律开盘卖」+1.70%、远高于「持有到收盘」-0.28%；且<b>前后半段都跑赢开盘卖</b>（+3.0% vs +2.28%、+1.41% vs +1.14%），稳健性可接受。<br><br>
 最关键的发现：<b>T+1日的高点有89-100%出现在上午10:30之前，随后平均回落4.6%-6.8%</b>。
 这解释了为什么「开盘卖」和「冲高回落卖」远优于「持有到收盘」——<b>打板买入后，次日的利润窗口在早盘，拖到收盘基本都会回吐</b>。
 </div>
</div>

<div class="card"><h2>一、数据说明与限制（先看）</h2>
 <div class="warn">
 <b>关于"分时图和1分钟图"：</b>实测各数据源后，<b>1分钟K线仅能回溯约5个交易日</b>（新浪/东财均如此），无法覆盖你要的三个月；
 通达信本地 <code>minline/fzline</code> 目录为空。<b>能覆盖三个月的最高粒度是15分钟K线</b>（本次用了09-08至12-11、1000根/股），
 因此本研究以15分钟分时路径替代1分钟图。1分钟级别更精细的"破均线2分钟"等规则仍无法验证。<br>
 均价与路径以15根/日和16根/日还原，卖出执行价存在粒度误差——已用三种执行假设做敏感性分析（见第四节）。
 </div>
</div>

<div class="card"><h2>二、T+1分时路径特征：利润在早盘</h2>
 {path_table()}
 <div class="insight" style="margin-top:14px;">
 所有档位从日内高点回落都在4.6%以上，平开档更是高达 -6.80%。高点绝大多数出现在10:30前。
 <b>推论：</b>次日卖出要"早"——要么开盘价直接卖，要么盯早盘冲高后的回落止盈；持有到收盘是最差选择。
 </div>
</div>

<div class="card"><h2>三、20+卖出规则全样本排名</h2>
 {rule_rank_table()}
 <p style="color:var(--sub);font-size:12.5px;">灰底"日内最高"为事后上限（不可实现），仅作参照。可执行规则中，移动止盈回落0.5%（触发价）最优 +3.93%。</p>
</div>

<div class="card"><h2>四、执行价假设敏感性（关键）</h2>
 {exec_table()}
 <div class="warn" style="margin-top:12px;">
 移动止盈的收益对执行价假设<b>极度敏感</b>：从乐观+3.18%到悲观+1.21%，差2个百分点。
 原因是15分钟K线内部价格路径未知——"峰值回落0.5%"触发后，实际能否精确成交在该价存疑。
 <b>报告以中性假设为主口径</b>，实盘请用更小粒度(1分钟)数据或实盘小样本验证执行效果。
 </div>
</div>

<div class="card"><h2>五、按高开档位穷举最优规则</h2>
 {bucket_best_table()}
 <div class="insight" style="margin-top:12px;">
 低开档任何规则都是亏的（竞价卖 -2.57%最优），印证"低开坚决卖"；
 平开~6%各档移动止盈回落0.5%显著优于开盘/收盘卖；
 高开≥6%开盘卖(+8.82%)已很接近日内最高(+9.77%)，继续博分时反而略降收益。
 </div>
</div>

<div class="card"><h2>六、最终推荐策略</h2>
 <div class="rec">
  <div class="big">{R['desc']}</div>
  <div style="margin-top:8px;color:#2e6b45;font-size:13.5px;">
   中性假设 +2.19% / 胜率55.1% · 乐观 +3.18% · 悲观 +1.21% · 全部显著优于持有到收盘 -0.28%
  </div>
 </div>
 {bucket_final_table()}
 <h3>稳健性：前后半段验证</h3>
 {seg_table()}
 <div class="insight" style="margin-top:12px;">
 组合策略在两个时间段都跑赢开盘卖，无过拟合明显迹象；但后半段整体收益衰减（市场环境影响），需注意策略收益随行情波动。
 </div>
</div>

<div class="card"><h2>七、操作建议</h2>
 <ul>
  <li><b>低开&lt;0</b>：竞价直接卖，不幻想反包（26笔全亏，竞价卖 -2.57% 已是最好）。</li>
  <li><b>平开0-2% / 高开2-6%</b>：早盘盯盘，价格从日内高点回落0.5%即止盈卖出。这三档最优收益分别达 +1.37%/+5.78%/+5.66%，明显优于持有收盘。</li>
  <li><b>高开≥6%</b>：开盘价直接卖（+8.82%），已接近当日最高，不必再博分时回落。</li>
  <li><b>不要持有到收盘</b>：全样本收盘卖 -0.28%，是唯一整体亏损的策略。</li>
  <li><b>执行落地</b>：移动止盈需要盘中盯价（建议1分钟粒度），15分钟级别只能给信号不能精确定价；实盘先小仓验证。</li>
 </ul>
</div>

<div class="foot">
 数据来源：新浪15分钟K线 · 月股池首板回测 · {META['n']}笔近三月样本<br>
 收益相对涨停买入价 · 未计交易成本与滑点 · 执行价为假设<br>
 免责声明：本研究为技术统计分析，不构成投资建议；市场有风险，投资需谨慎。
</div>
</div></body></html>'''
html_path=os.path.join(ROOT,'分时策略研究_近三月月股池首板.html')
open(html_path,'w',encoding='utf-8').write(html);print('[OK] HTML:',html_path)
