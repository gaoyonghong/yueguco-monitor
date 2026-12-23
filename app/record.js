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
  // v43：卖出信号 → 界面文案兜底（避免策略卖出因 exitMode 缺失被误显示成「竞价卖」）
  const SIG_LABELS = {
    low_auction: '竞价卖', trail_stop: '回落止盈', high_auction: '高开竞价卖',
    trail_low: '低开回落止盈', trail_high: '高开回落止盈',
    broken_board: '炸板卖出', tail_auction: '尾盘竞价出'
  };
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

  /** v43：读取可手改的峰值回落阈值（与 SellMonitor.trailThreshold 同口径） */
  function trailThreshold(bucket) {
    const key = bucket === 'low' ? 'trailLowFall'
      : bucket === 'high' ? 'trailHighFall' : 'trailMidFall';
    const src = (typeof Engine !== 'undefined' && Engine.state && Engine.state.thresholds)
      ? Engine.state.thresholds
      : (typeof CONFIG !== 'undefined' && CONFIG.thresholds ? CONFIG.thresholds : {});
    const v = parseFloat(src[key]);
    const def = bucket === 'low' ? 1.0 : bucket === 'high' ? 1.0 : 0.5;
    return (isFinite(v) && v > 0) ? v : def;
  }

  /** v44：用 T+1 当日 1 分钟分时回放三档峰值回落止盈。
   *  仅用于「盘中卖出监控未运行/信号丢失」时的事后结算兜底；
   *  高开≥6% 涉及三条件博连板门控，事后无法可靠还原，不自动回放（留给实时信号/日志）。
   *  v44 修复：不再强求日线中出现 T+1 那根 K 线（同花顺日线盘中/收盘后常滞后一天），
   *  改为「买入日(T)收盘价作昨收 + 当日分时首价作开盘」，并校验 T 为日线最新一根且距今日≤4自然日，
   *  避免拿今日分时套历史日期。
   *  @returns {price, sig, mode, time, peak, fall} 或 null（未触发/无分时）
   */
  async function replayTrailExit(item, code, mkt, bars, dIdx) {
    if (!API.fetchMinute || !bars || dIdx < 0 || dIdx >= bars.length) return null;
    const today = (typeof API.today8 === 'function') ? API.today8() : todayStr();
    const buyDate = String(bars[dIdx].date || '').replace(/-/g, '');
    const hasNextBar = dIdx + 1 < bars.length;
    const nextDate = hasNextBar ? String(bars[dIdx + 1].date || '').replace(/-/g, '') : '';
    // 分时接口只提供当日数据：必须确认 T+1 就是今天，绝不用今日分时套历史日期
    if (hasNextBar) {
      if (nextDate !== today) return null;
    } else {
      // 日线滞后（同花顺盘中/收盘后常缺当日K）：仅在 T 是最新一根且距今 1~4 自然日时回放
      const lastDate = String(bars[bars.length - 1].date || '').replace(/-/g, '');
      if (!buyDate || buyDate === today || buyDate !== lastDate) return null;
      if (today.length === 8 && buyDate.length === 8) {
        const dt = new Date(+today.slice(0,4), +today.slice(4,6) - 1, +today.slice(6));
        const db = new Date(+buyDate.slice(0,4), +buyDate.slice(4,6) - 1, +buyDate.slice(6));
        const diffDays = (dt - db) / 86400000;
        if (diffDays < 1 || diffDays > 4) return null;
      }
    }
    // T+1 的昨收 = 买入日(T)收盘价，即 bars[dIdx]，不是 T-1
    const prevClose = Number(bars[dIdx].close || 0);
    if (!(prevClose > 0)) return null;
    let rows = [];
    try { rows = await API.fetchMinute(code, mkt) || []; } catch (e) { return null; }
    if (!rows || rows.length < 2) return null;
    const first = String(rows[0].time || '').replace(':', '');
    if (first.indexOf('0930') !== 0 && first.indexOf('0915') !== 0) return null;
    const open = hasNextBar ? Number(bars[dIdx + 1].open || 0) : Number(rows[0].price || 0);
    if (!(open > 0)) return null;
    const oc = (open - prevClose) / prevClose * 100;
    const b = oc < 0 ? 'low' : (oc < 6 ? 'mid' : 'high');
    if (b === 'high') return null;
    const thr = trailThreshold(b);
    let peak = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const p = Number(r.price || 0);
      if (!(p > 0)) continue;
      peak = Math.max(peak, Number(r.high || 0), p);
      const fall = peak > 0 ? (peak - p) / peak * 100 : 0;
      if (fall >= thr) {
        const t = String(r.time || '').replace(':', '');
        return {
          price: p,
          sig: b === 'low' ? 'trail_low' : 'trail_stop',
          mode: b === 'low' ? '低开·回落' + thr + '%止盈' : '回落' + thr + '%·止盈卖出',
          time: t.length === 4 ? t.slice(0, 2) + ':' + t.slice(2) : t,
          open, prevClose, openChg: Number(oc.toFixed(2)),
          peak: Number(peak.toFixed(2)), fall: Number(fall.toFixed(2))
        };
      }
    }
    return null;
  }

  /** 把回放/日志得到的策略卖点写入记录（也可纠正此前按竞价卖结算的记录） */
  function writeStrategyExit(item, exit) {
    const price = Number(exit.price || 0);
    if (!(price > 0)) return false;
    item.exitPrice = price;
    item.exitSig = exit.sig || '';
    item.exitMode = exit.mode || SIG_LABELS[item.exitSig] || '策略卖出';
    item.exitTime = exit.time || '';
    if (!(item.buy > 0) && exit.buy > 0) item.buy = Number(Number(exit.buy).toFixed(2));
    item.sell = price;
    if (item.buy > 0) {
      item.ret = Number(((price - item.buy) / item.buy * 100).toFixed(2));
      item.status = '策略卖出';
      return true;
    }
    return false;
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
        // v43：已按开盘价结算但尚无策略信号的记录也允许被日志纠正
        if (item.exitPrice != null && item.exitSig) continue;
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
        if (writeStrategyExit(item, {
          price, sig: e.sellSignal, time: hit.time || '',
          mode: labelMatch ? labelMatch[1]
            : (e.sellSignal === 'trail_stop' ? '回落0.5%止盈'
              : e.sellSignal === 'trail_low' ? '低开峰值回落止盈'
              : e.sellSignal === 'trail_high' ? '高开未博连板·峰值回落止盈'
              : SIG_LABELS[e.sellSignal] || e.sellSignal),
          buy: !(item.buy > 0) ? prevClose : 0
        })) n++;
      }
    }
    if (n) save();
    return n;
  }

  /** 回填收益：优先策略实际卖出价(实时信号/日志/当日分时回放)；确无回落才按次日开盘价(竞价卖) */
  async function fillReturns() {
    const store = load();
    let filled = backfillFromLogs();
    const dates = Object.keys(store).sort();
    let pending = 0, failed = 0, corrected = 0;
    for (let di = 0; di < dates.length; di++) {
      const date = dates[di];
      const rec = store[date];
      for (const item of rec.items || []) {
        const poolItem = POOL.find(s => s.code === item.code);
        const mkt = poolItem ? poolItem.mkt : (item.code.charAt(0) === '6' ? '1' : '0');
        let bars = null, dIdx = -1;
        async function loadBars() {
          if (bars) return dIdx >= 0 ? bars : null;
          bars = await API.fetchDailyOpen(item.code, mkt, 120);
          dIdx = bars ? bars.findIndex(b => b.date.replace(/-/g, '') === date) : -1;
          return bars && dIdx >= 0 ? bars : null;   // v44：允许缺 T+1 日线，回放改用当日分时首价
        }
        // v43：此前被误按「竞价卖」结算的记录，在 T+1 当日分时可用时自动回放校正
        if (item.ret != null && !item.exitSig) {
          try {
            const bs = await loadBars();
            if (bs) {
              const replay = await replayTrailExit(item, item.code, mkt, bs, dIdx);
              if (replay && writeStrategyExit(item, replay)) { filled++; corrected++; continue; }
            }
          } catch (e) {}
          if (!item.exitMode) { item.exitMode = '竞价卖'; filled++; }
          continue;
        }
        if (item.ret != null) continue;
        pending++;
        if (item.exitPrice != null && item.buy > 0) {
          item.sell = Number(item.exitPrice);
          item.ret = Number(((item.sell - item.buy) / item.buy * 100).toFixed(2));
          item.status = item.exitMode ? '策略卖出' : '已结算';
          filled++;
          continue;
        }
        try {
          const bs = await loadBars();
          if (!bs) { failed++; continue; }
          const dayBar = bars[dIdx];
          if (!(item.buy > 0)) item.buy = Number(dayBar.high.toFixed(2));
          const isStrategy = item.exitPrice != null;
          // v44：日线缺 T+1 根时，用当日分时首价兜底竞价开盘价
          let nextOpen = (dIdx + 1 < bars.length) ? Number(bars[dIdx + 1].open) : 0;
          if (!isStrategy && !(nextOpen > 0) && API.fetchMinute) {
            try {
              const rows0 = await API.fetchMinute(item.code, mkt);
              if (rows0 && rows0.length) nextOpen = Number(rows0[0].price || 0);
            } catch (e) {}
          }
          if (isStrategy) {
            item.sell = Number(item.exitPrice);
          } else {
            // v43/v44：盘中监控未运行/日志缺失 → 用 T+1 当日分时回放三档移动止盈
            const replay = await replayTrailExit(item, item.code, mkt, bars, dIdx);
            if (replay && writeStrategyExit(item, replay)) { filled++; continue; }
            if (!(nextOpen > 0)) { failed++; continue; }
            item.sell = Number(nextOpen.toFixed(2));
            item.exitMode = '竞价卖';
          }
          item.ret = Number(((item.sell - item.buy) / item.buy * 100).toFixed(2));
          item.status = item.exitMode && item.exitSig ? '策略卖出' : '已结算';
          filled++;
        } catch (e) { failed++; /* 保留待次日 */ }
      }
    }
    if (filled) save();
    const remaining = dates.reduce((n, d) => n + (store[d].items || []).filter(it => it.ret == null).length, 0);
    return { filled, pending, failed, remaining, corrected };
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
