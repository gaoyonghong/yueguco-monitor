# -*- coding: utf-8 -*-
"""
近三个月 首板进二板 研究数据集
数据源：通达信本地日线(vipdoc) + 首封时间 + 5分钟分时 + 板块归属 + 大盘
口径：
  首板 = 涨停且前一交易日未涨停
  连板 = 次日收盘涨幅 >= 涨停幅度*0.9 (即次日再封涨停)
  次日竞价 = 次日开盘价相对涨停买入价的收益(ret_open)
  板块联动 = 当日池内同板块股票涨停数
  板块地位 = 首封时间排名 + 封单额 + 成交额在板块内排名
  v35：END 动态取指数最新交易日；最后一个交易日无T+1数据，生成 pending 待验证预测行
       首封时间缺失时用5分钟分时首次触板bar补推(first_src='5m')
"""
import struct, json, os, glob
from collections import defaultdict

BASE = 'D:/new_tdx/vipdoc'
OUT = os.path.dirname(os.path.abspath(__file__))
START = 20260901   # 近三个月起
END   = None       # 动态：取指数最新交易日，见下方 idx_dates

# 网络日线缓存（腾讯主源/新浪备源，全自动无需通达信下载）
NET_DAY_PATH = os.path.join(OUT, 'daily_network.json')
NET_DAY = json.load(open(NET_DAY_PATH, encoding='utf-8')) if os.path.exists(NET_DAY_PATH) else {}

def read_day(code, setcode):
    """优先网络日线（含最新交易日），通达信本地作为回落/更早历史补充。
    合并策略：以网络数据为准覆盖同日，本地仅补充网络缺失的更早交易日。"""
    net = NET_DAY.get(code, [])
    local = []
    market = 'sh' if str(setcode) == '1' else ('bj' if str(setcode) == '2' else 'sz')
    path = f'{BASE}/{market}/lday/{market}{code}.day'
    if os.path.exists(path):
        with open(path, 'rb') as f:
            data = f.read()
        for i in range(len(data) // 32):
            d = struct.unpack('<IIIIIIII', data[i*32:(i+1)*32])
            if d[0] < 19900000 or d[0] > 20991231:
                continue
            local.append({'date': d[0], 'open': d[1]/100.0, 'high': d[2]/100.0,
                          'low': d[3]/100.0, 'close': d[4]/100.0,
                          'amount': d[5], 'vol': d[6]})
    if not net:
        return local
    # 合并：本地更早的交易日 + 网络（覆盖同日）
    net_dates = {r['date'] for r in net}
    merged = [r for r in local if r['date'] not in net_dates] + net
    merged.sort(key=lambda x: x['date'])
    return merged

def limit_pct(code):
    if code.startswith('688') or code.startswith('689'):
        return 0.20
    if code.startswith('30'):
        return 0.20
    if code.startswith(('8','4','920')):
        return 0.30
    return 0.10

def is_limit_up(cur, prev, pct):
    if not prev or prev['close'] <= 0:
        return False
    chg = (cur['close'] - prev['close']) / prev['close']
    return chg >= pct - 0.005 and abs(cur['high'] - cur['close']) < 0.011

# ---------- 大盘 ----------
idx = read_day('000001', '1')
idx_map = {r['date']: r for r in idx}
idx_dates = sorted(idx_map.keys())
END = idx_dates[-1] if idx_dates else 20261218   # 跟随指数最新交易日自动滚动
print('数据窗口: %d ~ %d (指数最新交易日)' % (START, END))
def idx_state(date):
    if date not in idx_map:
        return {}
    pos = idx_dates.index(date)
    if pos < 25:
        return {}
    cur = idx_map[date]
    prev = idx_map[idx_dates[pos-1]]
    ma20 = sum(idx_map[d]['close'] for d in idx_dates[pos-20:pos]) / 20
    chg = (cur['close'] - prev['close']) / prev['close']
    ret5 = (cur['close'] - idx_map[idx_dates[pos-5]]['close']) / idx_map[idx_dates[pos-5]]['close']
    ret20 = (cur['close'] - idx_map[idx_dates[pos-20]]['close']) / idx_map[idx_dates[pos-20]]['close']
    return {'idx_chg': round(chg*100,2), 'idx_ma20': round(cur['close']/ma20-1,4),
            'idx_ret5': round(ret5*100,2), 'idx_ret20': round(ret20*100,2),
            'idx_above_ma20': 1 if cur['close'] > ma20 else 0}

# ---------- 股池 (125只用setcode, 128只config补充) ----------
pool = json.load(open(os.path.join(OUT,'yueguco_pool.json'), encoding='utf-8'))
seen = set(s['code'] for s in pool)
# 补 config 新增(君逸数码/软通动力/瑞芯微)
for c,sc in [('301172','0'),('301236','0'),('603893','1')]:
    if c not in seen:
        pool.append({'code':c,'setcode':sc}); seen.add(c)

# ---------- 板块归属 ----------
BM = json.load(open(os.path.join(OUT,'board_members.json'), encoding='utf-8'))
EXCLUDE_KW = ['基金','社保','QFII','机构','龙虎榜','融资','融券','解禁','减持','质押','亏损','ST','退市','预亏','预增','送转','高送','分红','次新','注册制','科创','创业','深股通','沪股通','标准普尔','富时','MSCI','AH股','B股','转债','昨日','连续','疑似','受限','举牌','重组','参股','拟','代表','标的','成份']
def clean_boards(code):
    out=[]
    for b in BM.get(code,[]):
        n=b.get('name','')
        if any(k in n for k in EXCLUDE_KW):
            continue
        if len(n)>14:
            continue
        out.append(n)
    return out
code2boards = {c:clean_boards(c) for c in seen}

# ---------- 首封时间 ----------
firsttime = {}   # code -> {date8: (type, time, fund万)}
for f in glob.glob(os.path.join(OUT,'firsttime','*.json')):
    raw=json.load(open(f,encoding='utf-8'))
    for code,recs in raw.items():
        d=firsttime.setdefault(code,{})
        for r in recs:
            if isinstance(r,list) and len(r)>=3:
                d[str(r[0]).replace('-','')] = (r[1], r[2], r[3] if len(r)>3 else 0)
def time_sec(t):
    try:
        p=str(t).split(':'); return int(p[0])*3600+int(p[1])*60+int(p[2])
    except: return 99999

# ---------- v35：5分钟分时补推首封时间 ----------
# firsttime 快照只到 2026-12-09，之后用首次触及涨停价的 5 分钟 bar 时间补推(精度±5分钟)
M5 = json.load(open(os.path.join(OUT,'minute5_onemonth.json'), encoding='utf-8'))
def first_from_5m(code, date8, limit_price):
    bars = M5.get(code, [])
    d = date8[:4] + '-' + date8[4:6] + '-' + date8[6:]
    day = [b for b in bars if b['day'][:10] == d]
    if not day: return None
    thr = limit_price * 0.998
    for b in day:
        if float(b['high']) >= thr:
            return b['day'][11:16] + ':00'
    return None

# ---------- 名称 ----------
names={}
try:
    nm=json.load(open(os.path.join(OUT,'all_stock_names.json'),encoding='utf-8'))
    names.update(nm if isinstance(nm,dict) else {})
except: pass

# ---------- 读取全部股票日线 ----------
allrecs = {}
for s in pool:
    code,sc=s['code'],s['setcode']
    recs=read_day(code,sc)
    if len(recs)>=30:
        allrecs[code]=recs

# ---------- 识别首板 ----------
trades=[]
for code,recs in allrecs.items():
    pct=limit_pct(code)
    recs=[r for r in recs if START<=r['date']<=END]
    if len(recs)<5: continue
    for i in range(1,len(recs)):
        cur,prev=recs[i],recs[i-1]
        if not is_limit_up(cur,prev,pct): continue
        if i>=2 and is_limit_up(prev,recs[i-2],pct): continue  # 连板非首板
        buy=cur['close']
        has_next = i+1 < len(recs)
        pending = 0
        if not has_next:
            if cur['date'] != END: continue   # 停牌/退市导致无T+1，非最新预测，跳过
            pending = 1                       # 最新交易日首板：待验证预测行
        if has_next:
            nxt=recs[i+1]
            ret_open=(nxt['open']-buy)/buy*100
            ret_close=(nxt['close']-buy)/buy*100
            ret_high=(nxt['high']-buy)/buy*100
            ret_low=(nxt['low']-buy)/buy*100
            is_lian=1 if ret_close>=pct*100*0.9 else 0
        else:
            ret_open=ret_close=ret_high=ret_low=None
            is_lian=None
        vol5=sum(r['vol'] for r in recs[max(0,i-5):i])/max(1,len(recs[max(0,i-5):i]))
        vol_ratio=cur['vol']/vol5 if vol5>0 else 0
        window=recs[max(0,i-60):i+1]
        hi60=max(r['high'] for r in window); lo60=min(r['low'] for r in window)
        pos60=(cur['close']-lo60)/(hi60-lo60) if hi60>lo60 else 0.5
        w20=recs[max(0,i-20):i+1]
        ma20=sum(r['close'] for r in w20)/len(w20)
        bias20=(cur['close']/ma20-1)*100
        prev_chg=(prev['close']-recs[i-2]['close'])/recs[i-2]['close']*100 if i>=2 else 0
        ft=firsttime.get(code,{}).get(str(cur['date']))
        if ft:
            first_time, seal_fund, first_src = ft[1], ft[2], 'tdx'
        else:
            first_time = first_from_5m(code, str(cur['date']), buy) or ''
            seal_fund, first_src = 0, ('5m' if first_time else 'unknown')
        first_sec=time_sec(first_time) if first_time else 99999
        trades.append({
            'pending':pending, 'first_src':first_src,
            'code':code, 'name':names.get(code,code), 'date':str(cur['date']),
            'limit':int(pct*100), 'buy':round(buy,2),
            'open':round(cur['open'],2),'close':round(cur['close'],2),
            'ret_open':round(ret_open,2) if ret_open is not None else None,
            'ret_close':round(ret_close,2) if ret_close is not None else None,
            'ret_high':round(ret_high,2) if ret_high is not None else None,
            'ret_low':round(ret_low,2) if ret_low is not None else None,
            'is_lian':is_lian,
            'vol_ratio':round(vol_ratio,2),'pos60':round(pos60*100,1),
            'bias20':round(bias20,1),'prev_chg':round(prev_chg,2),
            'amount_yi':round(cur['amount']/1e8,2),
            'first_time':first_time,'first_sec':first_sec,'seal_fund':round(seal_fund,1),
            'boards':code2boards.get(code,[]),
            **idx_state(cur['date'])
        })

# ---------- 板块联动 + 板块地位 ----------
# 当日池内所有涨停(code)按日期索引
zt_by_day=defaultdict(set)
for t in trades:
    zt_by_day[t['date']].add(t['code'])
# 当日全部首板(含连板?) 这里只统计首板样本内的联动
# 板块内涨停：用 trades 里同日同板块的其他首板
by_day_board=defaultdict(list)
for t in trades:
    for b in t['boards']:
        by_day_board[(t['date'],b)].append(t)

for t in trades:
    d=t['date']
    # 当日池内首板联动数
    t['day_lian_count']=len(zt_by_day[d])
    # 板块联动：选成分最多的有效板块
    best=''; bn=0
    for b in t['boards']:
        n=len([1 for t2 in trades if t2['date']==d and b in t2['boards']])
        if n>bn: bn=n; best=b
    t['board']=best
    same=[x for x in by_day_board[(d,best)] if x['code']!=t['code']] if best else []
    t['board_zt_n']=sum(1 for x in same if x['is_lian']==0) + 1  # 同板块当日首板数(含自己)
    t['board_co_zt']=len(same)  # 同板块联动首板数(不含自己)
    # 板块地位：首封时间排名(板块内) + 封单额排名
    if same:
        rank_time=1+sum(1 for x in same if x['first_sec']<t['first_sec'])
        rank_fund=1+sum(1 for x in same if x['seal_fund']>t['seal_fund'])
        rank_amt=1+sum(1 for x in same if x['amount_yi']>t['amount_yi'])
    else:
        rank_time=rank_fund=rank_amt=1
    t['board_rank_time']=rank_time
    t['board_rank_fund']=rank_fund
    t['board_rank_amt']=rank_amt
    # 全池首封排名(当日)
    day_sorted=sorted([x for x in trades if x['date']==d], key=lambda x:x['first_sec'])
    t['pool_rank_time']=day_sorted.index(t)+1 if t in day_sorted else 99

# ---------- 次日竞价超预期判定 ----------
# 基准：首板封板质量对应的合理高开。用次日竞价分档：
#   大超预期 ret_open>=5% / 超预期 3~5% / 符合 0~3% / 不及预期 <0
def auction_tag(r):
    o=r['ret_open']
    if o is None: return '待竞价'
    if o>=5: return '大超预期'
    if o>=3: return '超预期'
    if o>=0: return '符合预期'
    return '不及预期'
for t in trades:
    t['auction_tag']=auction_tag(t)

# ---------- 买点建议(基于连板概率先验, 后续由打分模型细化) ----------
# 规则：秒板/早盘首封+板块联动强+封单大 → 打板; 中高开+板块共振 → 半路; 低位+联动弱 → 低吸/观望
def buy_hint(t):
    if t['pending']: return '待验证'
    if t['is_lian'] and t['first_sec']<=34500 and t['board_co_zt']>=2:
        return '打板'
    if t['auction_tag'] in ('超预期','大超预期') and t['board_co_zt']>=1:
        return '半路'
    return '低吸'
for t in trades:
    t['buy_hint_base']=buy_hint(t)

# ---------- 保存 ----------
out_path=os.path.join(OUT,'lian2_dataset.json')
json.dump(trades, open(out_path,'w',encoding='utf-8'), ensure_ascii=False, indent=1)

# ---------- 概览 ----------
dates=sorted(set(t['date'] for t in trades))
done=[t for t in trades if not t['pending']]
lian=sum(1 for t in done if t['is_lian'])
print('近三月首板样本:',len(trades),'笔 (已验证',len(done),'/ 待验证预测',len(trades)-len(done),')')
print('交易日数:',len(dates),'范围:',dates[0],'~',dates[-1] if dates else '-')
print('连板:',lian,'连板率: %.1f%%'%(lian/len(done)*100 if done else 0))
print('有首封时间:',sum(1 for t in trades if t['first_time']),'(其中5分钟补推',sum(1 for t in trades if t['first_src']=='5m'),')')
print('有板块:',sum(1 for t in trades if t['board']))
print('\n=== 最近一周 ===')
for d in dates[-5:]:
    sub=[t for t in trades if t['date']==d]
    n=sum(1 for t in sub if t['pending'])
    l=sum(1 for t in sub if t['is_lian'])
    print('  %s 首板%2d 连板%2d 待验证%d'%(d,len(sub),l,n))
print('\n=== 最新交易日待验证预测 ===')
for t in trades:
    if t['pending']:
        print('  %s %s 首封%s 板块%s 联动%d 分位%.1f'%(t['code'],t['name'],t['first_time'] or '-',t.get('board') or '-',t.get('board_co_zt',0),t['pos60']))
print('保存:',out_path)
