# -*- coding: utf-8 -*-
"""根据 sell_strategy_v2_result.json 生成 V2 研报HTML + 逐笔明细Excel"""
import json, os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
D = json.load(open(os.path.join(BASE, 'sell_strategy_v2_result.json'), encoding='utf-8'))
C = D['conservative']; O = D['optimistic']
DETAIL = D['detail_conservative']; META = D['meta']; SUBS = C['subs']
ORDER = ['低开<0', '平开0-2%', '高开2-4%', '高开4-6%', '高开>=6%']

up = Font(color='FFc62828'); down = Font(color='FF2e7d32')

# ======== Excel ========
wb = Workbook(); ws = wb.active; ws.title = '逐笔明细'
headers = ['日期','排名','代码','名称','首封时间','首封时段','高开幅度%','策略动作','触发说明',
           'V2收益%','原竞价卖%','差额%','日内最低%','日内最高%','收盘%','持2日%','持3日%',
           '是否连板','三条件满足','大盘站线','联动数']
ws.append(headers)
for c in range(1, len(headers)+1):
    ws.cell(1,c).font = Font(bold=True, color='FFFFFFFF')
    ws.cell(1,c).fill = PatternFill('solid', fgColor='FF1a4d7a')
    ws.cell(1,c).alignment = Alignment(horizontal='center')
for d in DETAIL:
    dt=d['date']; ds=f'{dt[:4]}-{dt[4:6]}-{dt[6:]}' if len(dt)==8 else dt
    ws.append([ds,d['rank'],d['code'],d['name'],d['time'],d['slot'],d['ret_open'],
               d['action'],d['why'],d['sret'],d['ret_open'],d['delta'],d['ret_low'],
               d['ret_high'],d['ret_close'],d['ret_2d'],d['ret_3d'],
               '连板' if d['is_lian'] else '', '是' if d['triple'] else '',
               '站上' if d['idx_above_ma20'] else '跌破', d['day_lian_count']])
    rr=ws.max_row
    for col in (7,10,11,12,13,14,15,16,17):
        v=ws.cell(rr,col).value
        if isinstance(v,(int,float)):
            ws.cell(rr,col).font = up if v>0 else (down if v<0 else Font())

ws2=wb.create_sheet('分档汇总')
ws2.append(['高开档位','样本数','连板率%','原竞价卖均%','V2策略均%','V2胜率%','全持有均%'])
for c in range(1,8):
    ws2.cell(1,c).font=Font(bold=True,color='FFFFFFFF'); ws2.cell(1,c).fill=PatternFill('solid',fgColor='FF1a4d7a')
for b in ORDER:
    x=C['by_bucket'][b]
    ws2.append([b,x['stat']['n'],x['lian_rate'],x['orig']['avg'],x['stat']['avg'],x['stat']['win_rate'],x['hold']['avg']])
ws2.append(['合计/整体',META['n'],round(sum(1 for d in DETAIL if d['is_lian'])/META['n']*100,1),
            C['orig']['avg'],C['overall']['avg'],C['overall']['win_rate'],C['holdall']['avg']])
for c in range(1,8): ws2.cell(ws2.max_row,c).font=Font(bold=True)

ws3=wb.create_sheet('策略说明')
notes=[
 ['项目','说明'],
 ['样本',f"月股池每日首封最早前两只首板，{META['n']}笔/{META['days']}交易日，涨停价买入"],
 ['收益基准','相对涨停买入价'],
 ['①低开<0','坚决竞价卖 = 次日开盘价收益'],
 ['②平开0-2%','竞价卖落袋'],
 ['③高开2-4%','秒板持有(带动态退出)，非秒板竞价卖'],
 ['③秒板动态退出','回落至0.5%直接卖出；15分钟上均线持有、破均线2分钟未收回卖出'],
 ['③日线近似','分钟数据缺失：以ret_low<=0.5触发卖出；保守口径收盘<0.5按收盘价，否则0.5%；未触发持有到收盘'],
 ['④高开4-6%','竞价卖'],
 ['⑤高开>=6%','三条件(秒板/早盘+大盘站20日线+联动>=2)同时满足才持有博连板，否则竞价卖'],
 ['⑤持有退出','当日封板继续持有；连板失败尾盘竞价出(按收盘价)'],
 ['主口径','保守口径(避免前视偏差)；乐观口径仅作对照'],
 ['免责声明','技术研究，非投资建议；市场有风险'],
]
for row in notes: ws3.append(row)
for c in range(1,3):
    ws3.cell(1,c).font=Font(bold=True,color='FFFFFFFF'); ws3.cell(1,c).fill=PatternFill('solid',fgColor='FF1a4d7a')

xlsx=os.path.join(ROOT,'分档卖出策略V2_前两只首板收益明细.xlsx')
wb.save(xlsx); print('[OK] Excel:',xlsx)

# ======== HTML ========
def cls(v): return 'up' if v>0 else ('down' if v<0 else '')
def sg(v,s='%'): return ('+' if v>0 else '')+f'{v}{s}'

def kpi(label,val,sub,color=''):
    return f'<div class="kpi"><div class="ks">{label}</div><div class="kn {color}">{val}</div><div class="kf">{sub}</div></div>'

def bucket_table():
    s='<table><tr><th class="l">高开档位</th><th>笔数</th><th>连板率</th><th>原竞价卖</th><th class="hl">V2策略</th><th>策略胜率</th><th>全持有</th></tr>'
    for b in ORDER:
        x=C['by_bucket'][b]
        s+=(f'<tr><td class="l"><b>{b}</b></td><td>{x["stat"]["n"]}</td><td>{x["lian_rate"]}%</td>'
            f'<td class="{cls(x["orig"]["avg"])}">{sg(x["orig"]["avg"])}</td>'
            f'<td class="hl {cls(x["stat"]["avg"])}"><b>{sg(x["stat"]["avg"])}</b></td>'
            f'<td>{x["stat"]["win_rate"]}%</td>'
            f'<td class="{cls(x["hold"]["avg"])}">{sg(x["hold"]["avg"])}</td></tr>')
    s+=(f'<tr class="total"><td class="l"><b>整体</b></td><td>{META["n"]}</td>'
        f'<td>{round(sum(1 for d in DETAIL if d["is_lian"])/META["n"]*100,1)}%</td>'
        f'<td class="{cls(C["orig"]["avg"])}">{sg(C["orig"]["avg"])}</td>'
        f'<td class="hl {cls(C["overall"]["avg"])}"><b>{sg(C["overall"]["avg"])}</b></td>'
        f'<td>{C["overall"]["win_rate"]}%</td>'
        f'<td class="{cls(C["holdall"]["avg"])}">{sg(C["holdall"]["avg"])}</td></tr>')
    return s+'</table>'

def detail_actions():
    s='<table><tr><th class="l">高开档位</th><th class="l">策略动作</th><th>笔数</th><th>平均收益</th><th>胜率</th></tr>'
    for b in ORDER:
        acts=C['by_bucket'][b]['actions']
        for a,v in sorted(acts.items(),key=lambda kv:-kv[1]['n']):
            s+=(f'<tr><td class="l">{b}</td><td class="l">{a}</td><td>{v["n"]}</td>'
                f'<td class="{cls(v["avg"])}"><b>{sg(v["avg"])}</b></td><td>{v["win_rate"]}%</td></tr>')
    return s+'</table>'

def subs_table():
    labels={
     'ge6_三条件持有':'高开≥6% · 三条件满足 → 持有',
     'ge6_未达条件竞价卖':'高开≥6% · 未达三条件 → 竞价卖',
     'ge6_三条件连板持2日':'高开≥6% · 三条件+连板 → 持2日',
     'ge6_三条件连板持3日':'高开≥6% · 三条件+连板 → 持3日',
     'ge6_三条件未连板':'高开≥6% · 三条件但未连板',
     'miao24_动态退出':'高开2-4% · 秒板动态退出(合计)',
     'miao24_触发卖出':'高开2-4% · 秒板回落触发卖出',
     'miao24_未触发持有':'高开2-4% · 秒板未回落持有',
    }
    s='<table><tr><th class="l">子样本</th><th>笔数</th><th>胜率</th><th>平均收益</th></tr>'
    for k,v in SUBS.items():
        s+=(f'<tr><td class="l">{labels.get(k,k)}</td><td>{v["n"]}</td><td>{v["win_rate"]}%</td>'
            f'<td class="{cls(v["avg"])}"><b>{sg(v["avg"])}</b></td></tr>')
    return s+'</table>'

html=f'''<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>分档卖出策略V2 · 前两只首板收益研究</title>
<style>
:root{{--up:#c62828;--down:#2e7d32;--ink:#1a2330;--sub:#5a6675;--line:#e3e8ee;--bg:#f5f7fa;--card:#fff;--accent:#1a4d7a;--gold:#b8860b;}}
*{{box-sizing:border-box;}}
body{{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;line-height:1.75;font-size:15px;}}
.wrap{{max-width:1120px;margin:0 auto;padding:32px 22px 80px;}}
header.hero{{background:linear-gradient(135deg,#15324f 0%,#245b86 100%);color:#fff;border-radius:16px;padding:36px 42px;margin-bottom:24px;box-shadow:0 8px 28px rgba(20,50,80,.22);}}
header.hero h1{{margin:0 0 10px;font-size:27px;}}
header.hero .meta{{opacity:.9;font-size:14px;}}
header.hero .badge{{display:inline-block;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.3);padding:4px 12px;border-radius:20px;font-size:12px;margin:14px 8px 0 0;}}
.card{{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:24px 28px;margin-bottom:20px;box-shadow:0 2px 10px rgba(30,50,70,.04);}}
h2{{font-size:20px;margin:0 0 16px;padding-left:12px;border-left:4px solid var(--accent);color:#12243a;}}
h3{{font-size:16px;margin:18px 0 8px;color:#1a3a5c;}}
p{{margin:8px 0;}}
.tldr{{background:linear-gradient(180deg,#fffdf6,#fff9ea);border:1px solid #f0dfae;}}
.tldr .verdict{{font-size:15.5px;font-weight:600;color:#6b4e05;line-height:1.9;}}
.kpi-grid{{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:16px 0 4px;}}
.kpi{{background:#fff;border:1px solid var(--line);border-radius:12px;padding:15px 13px;text-align:center;}}
.ks{{font-size:12.5px;color:var(--sub);}} .kn{{font-size:25px;font-weight:700;line-height:1.3;}} .kf{{font-size:11.5px;color:var(--sub);}}
table{{width:100%;border-collapse:collapse;margin:10px 0;font-size:13.3px;}}
th,td{{padding:8px 7px;text-align:center;border-bottom:1px solid var(--line);}}
th{{background:#eef3f8;color:#26415c;font-weight:600;}}
td.l,th.l{{text-align:left;}} td.hl,th.hl{{background:#fffbf0;}}
tr.total td{{background:#f0f4f8;border-top:2px solid #c8d6e2;}}
.up{{color:var(--up);}} .down{{color:var(--down);}}
.rule-box{{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;}}
.rule{{border:1px solid var(--line);border-radius:10px;padding:13px 16px;background:#fbfcfe;}}
.rule .t{{font-weight:700;color:#173a5e;margin-bottom:4px;}} .rule .d{{font-size:13px;color:var(--sub);}}
.rule.hold{{border-left:4px solid var(--up);}} .rule.watch{{border-left:4px solid var(--gold);}} .rule.sell{{border-left:4px solid var(--down);}}
.warn{{background:#fff6f5;border:1px solid #f4cfca;border-radius:10px;padding:13px 18px;color:#7a2b22;font-size:13.5px;}}
.insight{{background:#f4f9ff;border:1px solid #cfe0f0;border-radius:10px;padding:13px 18px;color:#12405f;font-size:14px;}}
ul{{margin:8px 0;padding-left:22px;}} li{{margin:5px 0;}}
.foot{{text-align:center;color:#98a2ae;font-size:12px;margin-top:30px;line-height:1.9;}}
</style></head><body><div class="wrap">
<header class="hero">
 <h1>分档竞价卖出策略 V2 · 前两只首板收益研究</h1>
 <div class="meta">月股池125只 · 每日首封最早的前两只首板 · 涨停价买入 · {META['n']}笔 / {META['days']}交易日</div>
 <div><span class="badge">持有带三条件过滤</span><span class="badge">秒板动态退出</span><span class="badge">4-6%竞价卖</span><span class="badge">保守口径为主</span></div>
</header>

<div class="card tldr"><h2>核心结论（先看这里）</h2>
 <div class="verdict">
 V2策略整体收益 <span class="{cls(C['overall']['avg'])}"><b>{sg(C['overall']['avg'])}</b></span>（胜率 {C['overall']['win_rate']}%），
 较 V1（+0.78%）明显改善，但<b>仍略低于原策略「一律竞价卖」的 {sg(C['orig']['avg'])}（胜率 {C['orig']['win_rate']}%）</b>。<br><br>
 你的两条改进都方向正确：<b>① 高开≥6%加三条件过滤</b>——未达条件的21笔改为竞价卖（{sg(SUBS['ge6_未达条件竞价卖']['avg'])}），
 避免了无条件持有的回吐；<b>② 4-6%改竞价卖</b>——该档竞价卖 {sg(C['by_bucket']['高开4-6%']['orig']['avg'])} 显著优于持有 3.19%。<br><br>
 但制约收益的根本矛盾未变：<b>涨停价买入下，高开溢价已在开盘价兑现</b>。
 三条件满足的16笔持有到收盘 {sg(SUBS['ge6_三条件持有']['avg'])}，仍低于其竞价卖 9.19%。
 真正值得持有的是其中<b>连板的10笔</b>（持2日 {sg(SUBS['ge6_三条件连板持2日']['avg'])}、持3日 {sg(SUBS['ge6_三条件连板持3日']['avg'])}），
 但连板失败那6笔是 {sg(SUBS['ge6_三条件未连板']['avg'])}，两者相抵后拉低整体。
 </div>
</div>

<div class="card"><h2>一、策略总览</h2>
 <div class="kpi-grid">
  {kpi('原策略·全部竞价卖',sg(C['orig']['avg']),f"胜率{C['orig']['win_rate']}%",'up')}
  {kpi('V2策略·保守(主)',sg(C['overall']['avg']),f"胜率{C['overall']['win_rate']}%")}
  {kpi('V2策略·乐观(对照)',sg(O['overall']['avg']),f"胜率{O['overall']['win_rate']}%")}
  {kpi('全部持有到收盘',sg(C['holdall']['avg']),f"胜率{C['holdall']['win_rate']}%",'down')}
 </div>
 <div class="rule-box" style="margin-top:16px;">
  <div class="rule sell"><div class="t">① 低开&lt;0 / ② 平开0-2%</div><div class="d">低开坚决竞价卖（连板率仅3.3%）；平开竞价卖落袋。</div></div>
  <div class="rule watch"><div class="t">③ 高开2-4%</div><div class="d">秒板持有带动态退出（回落0.5%卖、15分钟上均线持、破均线2分钟未收回卖）；非秒板竞价卖。</div></div>
  <div class="rule sell"><div class="t">④ 高开4-6%</div><div class="d">竞价卖。样本33笔，竞价卖 +4.95% vs 持收盘 +3.19%，竞价卖明显更优。</div></div>
  <div class="rule hold"><div class="t">⑤ 高开≥6%（三条件持有）</div><div class="d">仅当「秒板/早盘首封 + 大盘站上20日线 + 板块联动≥2」同时满足才持有博连板；否则竞价卖。持有中当日未封板则尾盘竞价出。</div></div>
 </div>
</div>

<div class="card"><h2>二、分档表现</h2>
 {bucket_table()}
 <p style="color:var(--sub);font-size:12.5px;">整体收益按策略逐笔计算（非简单平均）。全持有=全部拿到次日收盘。</p>
 <h3>各档内部动作拆分</h3>
 {detail_actions()}
</div>

<div class="card"><h2>三、关键子样本：持有到底划不划算</h2>
 {subs_table()}
 <div class="insight" style="margin-top:14px;">
 <b>三条件过滤的价值：</b>它把「未达条件」的高开≥6%票筛出去竞价卖（+8.60%），把条件满足的留下持有。
 但即使条件满足，持有到收盘（+5.74%）仍不如竞价卖（+9.19%）——过滤提高了连板概率（62.5% vs 42.9%），却没能提高当日收益。<br>
 <b>结论：</b>这套策略里「持有」的唯一超额收益来源是<b>连板成功后的多日持有</b>（持2日+17.18%、持3日+18.29%），
 前提是你能承受未连板那6笔的 -1.36%。若追求单日确定性收益，竞价卖整体更优。
 </div>
</div>

<div class="card"><h2>四、数据边界与近似说明（重要）</h2>
 <div class="warn">
 本报告基于本地通达信<b>日线</b>数据。经查，通达信 <code>minline/fzline</code> 目录为空，东财历史分钟数据无法覆盖全部347笔样本，
 因此以下盘中时序规则<b>无法精确回测</b>，已做日线近似：<br>
 <ul>
  <li><b>「回落至0.5%直接卖出」</b>：以日内最低收益 ret_low≤0.5% 视为触发。主口径(保守)：若当日收盘&lt;0.5% 按收盘价成交（避免"跌停票却卖在0.5%"的前视偏差），否则按0.5%；未触发则持有到收盘。</li>
  <li><b>「15分钟上涨至均线以上持有，回落破均线两分钟未收回卖出」</b>：需分钟级均价与时序判断，日线无法还原，统一以「持有到收盘」作代理。这部分是策略效果的主要不确定来源。</li>
  <li><b>「连板失败尾盘集合竞价出」</b>：以收盘价近似（尾盘竞价成交价≈收盘价），合理。</li>
 </ul>
 因此 V2 收益为<b>信号级近似</b>，实际盘中执行结果会因分时路径而偏差。若需精确验证分时段规则，需补齐历史1分钟数据。
 </div>
</div>

<div class="card"><h2>五、策略建议</h2>
 <ul>
  <li><b>默认竞价卖仍是收益最优的单日动作</b>（+1.39%）。V2 通过规则 refinement 缩小了差距（+1.20%），但未反超。</li>
  <li><b>持有只在一种情况下真正划算</b>：高开≥6% + 三条件满足 + 当日确认封板。此时持2日/3日收益显著（+17%~18%）。可在封板后持有，次日不连板则竞价出。</li>
  <li><b>连板失败是持有的主要风险</b>：三条件满足但未连板的6笔，持有到收盘 -1.36%。建议封板失败当日尾盘无条件出，不恋战。</li>
  <li><b>2-4%秒板动态退出</b>：13笔中8笔触发回落卖出（均-1.19%）、5笔未回落持有（均+7.83%）。规则方向正确——及时止损保住了大部分利润，但均线细则是黑箱，建议实盘用小样本验证。</li>
  <li><b>4-6%竞价卖</b>已验证是最优处理，保留。</li>
 </ul>
</div>

<div class="foot">
 数据来源：本地通达信日线 · 月股池首板回测 · 连板环境分析<br>
 收益相对涨停买入价 · 未计交易成本与滑点 · 盘中时序规则为日线近似<br>
 免责声明：本研究为技术统计分析，不构成投资建议；市场有风险，投资需谨慎。
</div>
</div></body></html>'''

html=os.path.join(ROOT,'分档卖出策略V2_前两只首板收益研究.html')
open(html,'w',encoding='utf-8').write(html); print('[OK] HTML:',html)
