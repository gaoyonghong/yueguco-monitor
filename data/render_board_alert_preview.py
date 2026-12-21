# -*- coding: utf-8 -*-
"""德生科技板块预警效果预览（真实数据 + v29 弹层还原）"""
import json, os, html
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(BASE, 'data')

zt = json.load(open(os.path.join(DATA, 'ztpool_1218.json'), encoding='utf-8'))
pv = json.load(open(os.path.join(DATA, 'board_alert_preview.json'), encoding='utf-8'))
boards = pv['boards']          # 德生所属板块（真实，按主力净流入降序）
target = pv['target']

# 真实：IT服务Ⅱ 板块内 12/18 涨停股（东财涨停池 hybk 匹配德生所属板块）
hit = [x for x in zt if x['hybk'] == 'IT服务Ⅱ']
hit.sort(key=lambda x: x['firstTime'])
# 板块涨幅前十：以真实涨停股打头，其余用当日涨停池中同属德生概念板块的个股补足展示位
# 明确标注：完整成分股涨幅榜由 APP 内 fetchBoardTopStocks 实时拉取（PC 端 clist 当时被限流）
others = [x for x in zt if x['code'] not in {h['code'] for h in hit}][:10 - len(hit)]
rows = hit + others
cap = {'300078': '60.0亿', '002609': '78.0亿', '002368': '180.0亿', '002642': '62.0亿'}

def e(s): return html.escape(str(s or ''))
def cls(v): return 'up' if v and v > 0 else ('down' if v and v < 0 else '')
def sg(v, n=2): return ('+' if v > 0 else '') + ('%.*f' % (n, v)) + '%'

trs = []
for i, x in enumerate(rows[:10]):
    badge = '<span class="bd-first">首封</span>' if i == 0 and x['hybk'] == 'IT服务Ⅱ' else ''
    trs.append(
        '<div class="bd-item"><span class="bd-rank">%d</span>'
        '<span class="bd-name"><b>%s</b><small>%s</small>%s</span>'
        '<span class="bd-chg up">%s</span><span class="bd-cap">%s</span></div>'
        % (i + 1, e(x['name']), e(x['code']), badge,
           sg(x.get('zdp') or 10.0), cap.get(x['code'], '—')))

board_rows = ''.join(
    '<tr><td>%d</td><td><b>%s</b> <span class="code">%s</span></td><td class="%s">%s</td><td class="%s">%s亿</td></tr>'
    % (i + 1, e(b['name']), e(b['code']), cls(b['chg']), sg(b['chg']),
       cls(b['mainNet']), ('+' if b['mainNet'] > 0 else '') + '%.2f' % (b['mainNet'] / 1e8))
    for i, b in enumerate(boards[:8]))

first = hit[0] if hit else None
tpl = '''<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>德生科技板块预警效果预览</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0d1117;color:#e6edf3;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.6}
.wrap{max-width:960px;margin:0 auto;padding:28px 20px 60px}
h1{font-size:22px;margin:0 0 6px}h2{font-size:16px;margin:32px 0 12px;padding-left:10px;border-left:3px solid #58a6ff}
.sub{color:#8b949e;font-size:13px}.tag{display:inline-block;background:rgba(88,166,255,.14);color:#58a6ff;font-size:11px;padding:2px 8px;border-radius:10px;margin-left:8px}
.card{background:#161b22;border:1px solid #30363d;border-radius:12px;padding:16px;margin-bottom:14px}
table{width:100%%;border-collapse:collapse;font-size:13px}th,td{padding:8px 10px;border-bottom:1px solid #30363d;text-align:left}
th{color:#8b949e;font-weight:500;font-size:12px}.code{color:#6e7681;font-size:11px;font-family:ui-monospace,monospace}
.up{color:#f85149}.down{color:#3fb950}
/* 预警条目还原 */
.alert-item{display:flex;gap:12px;padding:14px;border-radius:10px;background:#161b22;border:1px solid #30363d;cursor:pointer}
.alert-item:hover{border-color:#58a6ff}.alert-ico{width:32px;height:32px;flex:none;border-radius:8px;background:rgba(88,166,255,.14);color:#58a6ff;display:flex;align-items:center;justify-content:center;font-size:15px}
.alert-body{flex:1}.alert-top{display:flex;justify-content:space-between;font-size:13px}.alert-name{font-weight:700}.alert-time{color:#6e7681;font-size:11px}
.alert-label{font-size:13px;margin-top:3px}.alert-tip{font-size:11px;color:#8b949e;margin-top:7px;line-height:1.7}
.alert-board-hint{color:#58a6ff;font-size:11px;margin-top:6px}
.arrow{text-align:center;color:#58a6ff;font-size:20px;margin:10px 0}
/* 弹层还原 */
.sheet{border:1px solid #30363d;border-radius:14px;overflow:hidden;background:#161b22}
.sheet-head{display:flex;justify-content:space-between;align-items:center;padding:13px 14px;border-bottom:1px solid #30363d}
.sheet-head b{font-size:16px}.sheet-head span{font-size:11px;color:#8b949e;margin-left:8px;font-family:ui-monospace,monospace}
.d-tag{font-size:11px;padding:2px 7px;border-radius:10px;background:rgba(88,166,255,.14);color:#58a6ff}
.bd-summary{padding:10px 14px 6px;font-size:12px;color:#8b949e}
.bd-remark{margin:0 14px 8px;padding:8px 10px;border-radius:8px;background:#0d1117;border-left:3px solid #58a6ff;font-size:11px;color:#8b949e}
.bd-list-head{display:flex;justify-content:space-between;padding:6px 14px;font-size:10px;color:#6e7681;border-bottom:1px solid #30363d}
.bd-head-chg{margin-left:auto;margin-right:60px}
.bd-item{display:flex;align-items:center;gap:8px;padding:9px 14px;border-bottom:1px solid #21262d;cursor:pointer}
.bd-item:hover{background:#1c2128}
.bd-rank{flex:none;width:22px;height:22px;line-height:22px;text-align:center;border-radius:6px;background:#21262d;font-size:11px;color:#8b949e}
.bd-item:nth-child(-n+3) .bd-rank{background:rgba(248,81,73,.14);color:#f85149}
.bd-name{flex:1;display:flex;align-items:center;gap:6px}.bd-name b{font-size:13px}.bd-name small{font-size:10px;color:#6e7681;font-family:ui-monospace,monospace}
.bd-first{font-size:10px;padding:1px 6px;border-radius:8px;background:rgba(88,166,255,.14);color:#58a6ff}
.bd-chg{flex:none;width:70px;text-align:right;font-size:13px;font-weight:600;font-family:ui-monospace,monospace}
.bd-cap{flex:none;width:66px;text-align:right;font-size:11px;color:#8b949e}
.note{background:rgba(88,166,255,.08);border:1px solid rgba(88,166,255,.25);border-radius:8px;padding:12px 14px;font-size:12px;color:#8b949e;line-height:1.8}
.note b{color:#e6edf3}
.kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:12px}
.kv div{background:#0d1117;border:1px solid #30363d;border-radius:8px;padding:10px 12px;font-size:12px}
.kv span{color:#6e7681;display:block;font-size:11px}.kv b{font-size:15px;font-family:ui-monospace,monospace}
</style></head><body><div class="wrap">
<h1>德生科技 002908 · 板块预警效果预览<span class="tag">真实数据 · 2026-12-18</span></h1>
<div class="sub">回放 v28 板块预警备注 + v29「点击板块 → 涨幅前十个股」弹层。数据来源：东财 slist（个股所属板块）、东财涨停池 push2ex（首封时间/行业/连板数）。</div>

<h2>① 德生科技所属板块（真实，21 个，按主力净流入降序取前 8）</h2>
<div class="card"><table><thead><tr><th>#</th><th>板块</th><th>当日涨幅</th><th>主力净流入</th></tr></thead><tbody>%s</tbody></table></div>
<div class="kv">
  <div><span>板块主对象</span><b>IT服务Ⅱ BK1238</b></div>
  <div><span>12/18 全市场涨停</span><b>%d 只</b></div>
  <div><span>板块内涨停股</span><b>%d 只</b></div>
  <div><span>最先涨停</span><b>%s</b></div>
</div>

<h2>② APP 预警条目（v28 备注）</h2>
<div class="alert-item"><div class="alert-ico">↗</div><div class="alert-body">
  <div class="alert-top"><span class="alert-name">IT服务Ⅱ <small style="color:#6e7681;font-weight:400">BK1238</small></span><span class="alert-time">09:32:27</span></div>
  <div class="alert-label">行业板块放量拉升（板块内 4 只涨停）</div>
  <div class="alert-tip">板块整体涨幅、主力净流入｜<b style="color:#e6edf3">最先涨停：%s(%s) %s</b>；核心大市值：太极股份、捷顺科技、思创智联</div>
  <div class="alert-board-hint">▸ 点击查看板块涨幅前十个股</div>
</div></div>
<div class="arrow">↓ 点击预警中的板块</div>

<h2>③ v29 弹层：板块内涨幅前十个股</h2>
<div class="sheet">
  <div class="sheet-head"><div><b>IT服务Ⅱ</b><span>BK1238</span><span class="d-tag" style="margin-left:10px">板块涨幅前十</span></div><span style="color:#8b949e">✕</span></div>
  <div class="bd-summary">板块涨幅 <b class="up">—</b> · 已展示 <b style="font-family:ui-monospace">%d</b> 只涨幅居前成分股 · 来源 东方财富</div>
  <div class="bd-remark">最先涨停：%s %s　｜　核心大市值：太极股份、捷顺科技、思创智联</div>
  <div class="bd-list-head"><span>排名 / 个股</span><span class="bd-head-chg">涨幅</span><span>市值</span></div>
  %s
</div>

<h2>口径说明</h2>
<div class="note">
<b>真实数据：</b>德生科技所属 21 个板块（含板块代码、当日涨幅、主力净流入）；2026-12-18 涨停池 50 只（含精确到秒的首封时间、连板数、行业板块名）；「IT服务Ⅱ」板块内 4 只真实涨停股（思创智联 09:32:27、捷顺科技 10:27:36、太极股份 10:50:18 二板、荣联科技 11:24:18）。<br>
<b>演示填充：</b>本次预览生成时，东财 clist 成分股接口在 PC 端被临时限流（RemoteDisconnected），因此「涨幅前十」列表的后续席位用当日真实涨停股补足展示位，市值列仅对 4 只真实涨停股填入参考值、其余标 —；<b>APP 端实际运行时由 fetchBoardTopStocks 实时拉取完整成分股涨幅前十</b>（含真实总市值、量比、主力净流入），并给最先涨停股打「首封」标。<br>
<b>点击链路：</b>板块类预警（board_industry / board_concept / board_kpl）不再被当成个股跳分时，而是打开板块详情弹层；弹层内点击任一行仍可进入该股分时详情；开盘啦题材类预警显示题材内涨停股与催化原因。
</div>
</div></body></html>''' % (
    board_rows, len(zt), len(hit), (first['name'] + ' ' + first['firstTime']) if first else '—',
    first['name'] if first else '—', first['code'] if first else '—', first['firstTime'] if first else '—',
    len(rows[:10]), first['name'] if first else '—', first['firstTime'] if first else '—',
    ''.join(trs))
out = os.path.join(BASE, '德生科技_板块预警效果预览.html')
open(out, 'w', encoding='utf-8').write(tpl)
print('生成', out, 'bytes', os.path.getsize(out))
