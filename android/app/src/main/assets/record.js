/* ============================================================
 * record.js — 每日首板前两只记录（隔日竞价卖）
 * 每日自动取涨停池 → 月股池内首板按首封时间取前两只 → 存档
 * 次日自动回填开盘价收益；支持导出CSV
 * ============================================================ */
const Record = (() => {

  const KEY = 'ygc_daily_firstboard_v1';
  // 会写入结算结果的卖出信号（持有/入场类信号不写）
  const STRATEGY_EXIT_SIGS = ['low_auction', 'trail_stop', 'high_auction',
    'trail_low', 'trail_high', 'broken_board', 'tail_auction'];
  let cache = null;

  function load() {
    if (cache) return cache;
    try { cache = JSON.parse(localStorage.getItem(KEY) || '{}'); }
    catch (e) { cache = {}; }

    // 内置历史回测记录：首次打开或老版本升级后自动合并，不覆盖用户当日手动记录。
    // 这样首板页打开即有 347 笔已结算样本，结算按钮不会再误报“暂无可结算记录”。
    let merged = false;
    if (typeof window !== 'undefined' && window.HISTORY_RECORDS &&
        window.HISTORY_RECORDS.days) {
      const days = window.HISTORY_RECORDS.days;
      for (const d of Object.keys(days)) {
        if (!cache[d]) { cache[d] = days[d]; merged = true; }
      }
    }
    if (merged) save();
    return cache;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch (e) {}
  }

  /** 抓取当日月股池内首板，按首封时间取前两只，写入存档 */
  async function captureToday() {
    const poolCodes = new Set(POOL.map(s => s.code));
    const zt = await API.fetchLimitUpPool();
    if (!zt.list || !zt.list.length) return { ok: false, msg: '涨停池暂无数据（可能非交易时段）' };
    const date = zt.date || todayStr();
    const mine = zt.list.filter(x => poolCodes.has(x.code));
    if (!mine.length) return { ok: true, date, added: 0, msg: '当日月股池内无首板' };
    // 接口已按 fbt 升序，再保险排一次
    mine.sort((a, b) => a.firstTime.localeCompare(b.firstTime));
    const top2 = mine.slice(0, 2);
    const store = load();
    const rec = store[date] || { date, items: [] };
    let added = 0;
    top2.forEach((x, i) => {
      if (rec.items.some(it => it.code === x.code)) return;
      // 买入价=涨停价：用昨收×(1+涨幅限制)估算；这里用涨停池的最新价字段近似
      rec.items.push({
        rank: i + 1, code: x.code, name: x.name,
        firstTime: x.firstTime, lastTime: x.lastTime,
        fund: x.fund, boardCount: x.boardCount, theme: x.theme,
        buy: 0,          // 买入价稍后由K线回填
        sell: null,      // 次日开盘价
        ret: null,       // 收益率
        status: '待次日'
      });
      added++;
    });
    store[date] = rec;
    save();
    return { ok: true, date, added, items: rec.items, msg: '已记录 ' + added + ' 只首板' };
  }

  function todayStr() {
    const d = new Date();
    return '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }
  function fmtDate(s) { return s ? (s.slice(0,4) + '-' + s.slice(4,6) + '-' + s.slice(6)) : s; }

  /** 卖出策略信号回写：由 SellMonitor.fire() 调用，把实际卖出价/模式写入结算记录 */
  function applyStrategyExit(buyDate, code, exit) {
    const store = load();
    const rec = store[buyDate];
    if (!rec) return false;
    const item = (rec.items || []).find(it => it.code === code);
    if (!item || item.exitPrice != null) return false;
    const price = Number(exit.price || 0);
    if (!(price > 0)) return false;
    item.exitPrice = price;
    item.exitSig = exit.sig || '';
    item.exitMode = exit.mode || exit.sig || '策略卖出';
    item.exitTime = exit.time || '';
    if (!(item.buy > 0) && exit.buy > 0) item.buy = Number(Number(exit.buy).toFixed(2));
    if (item.buy > 0) {
      item.sell = price;
      item.ret = Number(((price - item.buy) / item.buy * 100).toFixed(2));
      item.status = '策略卖出';
    }
    save();
    return true;
  }

  /** 从已有预警日志回填策略卖出：修复“日志已止盈、结算仍按开盘价”的历史记录 */
  function backfillFromLogs() {
    if (typeof LOG === 'undefined' || !LOG.get) return 0;
    let logs = [];
    try { logs = LOG.get('all') || []; } catch (e) { return 0; }
    const store = load();
    let n = 0;
    for (const date of Object.keys(store)) {
      const rec = store[date];
      for (const item of rec.items || []) {
        if (item.exitPrice != null) continue;
        const hit = logs.find(l => {
          const e = l && l.extra;
          if (!e || !e.sellSignal || STRATEGY_EXIT_SIGS.indexOf(e.sellSignal) < 0) return false;
          if (e.buyDate !== date) return false;
          return (l.message || '').indexOf('(' + item.code + ')') >= 0;
        });
        if (!hit) continue;
        const e = hit.extra;
        const price = Number(e.price || 0);
        if (!(price > 0)) continue;
        const chg = Number(e.chg || 0);
        const prevClose = chg > -99 ? price / (1 + chg / 100) : 0;
        const labelMatch = (hit.message || '').match(/【卖出策略·([^】]+)】/);
        item.exitPrice = price;
        item.exitSig = e.sellSignal;
        item.exitMode = labelMatch ? labelMatch[1]
          : (e.sellSignal === 'trail_stop' ? '回落0.5%止盈'
            : e.sellSignal === 'trail_low' ? '低开峰值回落止盈'
            : e.sellSignal === 'trail_high' ? '高开未博连板·峰值回落止盈'
            : e.sellSignal);
        item.exitTime = hit.time || '';
        if (!(item.buy > 0) && prevClose > 0) item.buy = Number(prevClose.toFixed(2));
        item.sell = price;
        if (item.buy > 0) {
          item.ret = Number(((price - item.buy) / item.buy * 100).toFixed(2));
          item.status = '策略卖出';
          n++;
        }
      }
    }
    if (n) save();
    return n;
  }

  /** 回填收益：优先用策略实际卖出价；无信号才按次日开盘价（竞价卖） */
  async function fillReturns() {
    const store = load();
    let filled = backfillFromLogs();
    const dates = Object.keys(store).sort();
    let pending = 0, failed = 0;
    for (let di = 0; di < dates.length; di++) {
      const date = dates[di];
      const rec = store[date];
      for (const item of rec.items || []) {
        if (item.ret != null) continue;
        pending++;
        if (item.exitPrice != null && item.buy > 0) {
          item.sell = Number(item.exitPrice);
          item.ret = Number(((item.sell - item.buy) / item.buy * 100).toFixed(2));
          item.status = item.exitMode ? '策略卖出' : '已结算';
          filled++;
          continue;
        }
        const poolItem = POOL.find(s => s.code === item.code);
        const mkt = poolItem ? poolItem.mkt : (item.code.charAt(0) === '6' ? '1' : '0');
        try {
          const bars = await API.fetchDailyOpen(item.code, mkt, 120);
          if (!bars || bars.length < 2) { failed++; continue; }
          const dIdx = bars.findIndex(b => b.date.replace(/-/g, '') === date);
          if (dIdx < 0) { failed++; continue; }
          const dayBar = bars[dIdx];
          if (!(item.buy > 0)) item.buy = Number(dayBar.high.toFixed(2));
          const isStrategy = item.exitPrice != null;
          if (!isStrategy && dIdx + 1 >= bars.length) { failed++; continue; }
          const sell = isStrategy ? Number(item.exitPrice) : bars[dIdx + 1].open;
          item.sell = Number(sell.toFixed(2));
          item.ret = Number(((item.sell - item.buy) / item.buy * 100).toFixed(2));
          item.status = isStrategy ? '策略卖出' : '已结算';
          filled++;
        } catch (e) { failed++; /* 保留待次日 */ }
      }
    }
    if (filled) save();
    const remaining = dates.reduce((n, d) => n + (store[d].items || []).filter(it => it.ret == null).length, 0);
    return { filled, pending, failed, remaining };
  }

  /** 统计 */
  function stats() {
    const store = load();
    let n = 0, win = 0, sum = 0;
    const days = Object.keys(store).sort();
    days.forEach(d => store[d].items.forEach(it => {
      if (it.ret != null) { n++; if (it.ret > 0) win++; sum += it.ret; }
    }));
    return { days: days.length, n, win, winRate: n ? (win / n * 100).toFixed(1) : '0.0',
             avg: n ? (sum / n).toFixed(2) : '0.00', total: sum.toFixed(2) };
  }

  /** 全部记录（按日期倒序） */
  function all() {
    const store = load();
    return Object.keys(store).sort().reverse().map(d => store[d]);
  }

  /** 导出CSV文本 */
  function exportCSV() {
    const rows = ['日期,排名,代码,名称,首封时间,最后封板,封单额(万),开板次数,题材,买入价,卖出价,收益率%,状态,卖出模式,卖出信号'];
    all().forEach(rec => (rec.items || []).forEach(it => {
      rows.push([
        fmtDate(rec.date), it.rank, it.code, '"' + (it.name||'') + '"', it.firstTime, it.lastTime || '',
        it.fund ? (it.fund / 10000).toFixed(2) : '', it.boardCount, '"' + (it.theme||'') + '"',
        it.buy || '', it.sell || '', it.ret == null ? '' : it.ret, it.status,
        '"' + (it.exitMode || '') + '"', it.exitSig || ''
      ].join(','));
    }));
    const st = stats();
    rows.push('');
    rows.push('汇总,笔数' + st.n + ',胜率' + st.winRate + '%,平均收益' + st.avg + '%,累计' + st.total + '%');
    return '\ufeff' + rows.join('\r\n');
  }

  return { captureToday, fillReturns, applyStrategyExit, stats, all, exportCSV, load };
})();
