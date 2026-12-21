/* ============================================================
 * auction.js — 每日竞价选股（竞价后自动扫描）
 * 条件：当前监控池内，竞价涨幅 > 阈值(默认4%)
 * 标记：上个交易日是否首板（涨停且前一日未涨停）/ 未涨停
 * ============================================================ */
const Auction = (() => {

  const KEY = 'ygc_auction_v1';
  let cache = null;

  function load() {
    if (cache) return cache;
    try { cache = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { cache = null; }
    return cache;
  }
  function save(data) {
    cache = data;
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
  }
  function todayStr() {
    const d = new Date();
    return '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }
  function fmtDate(s) { return s ? s.slice(0,4) + '-' + s.slice(4,6) + '-' + s.slice(6) : s; }

  function limitPct(code, name) {
    let pct = /^(30|688|8|4)/.test(code) ? 20 : 10;
    if (/ST/i.test(name || '')) pct = 5;
    return pct;
  }

  /** 判断某根K线是否涨停（收盘涨幅接近涨停幅度） */
  function isLimitBar(bars, idx, pct) {
    if (idx <= 0 || idx >= bars.length) return false;
    const prev = bars[idx - 1].close, cur = bars[idx].close;
    if (!prev || !cur) return false;
    return (cur - prev) / prev * 100 >= pct * 0.92;
  }

  /** 判断"上个交易日"状态：首板 / 未涨停 / 连板(≥2板) */
  function prevDayStatus(bars, name, code) {
    if (!bars || bars.length < 3) return { tag: '未知', first: false, chg: 0 };
    const pct = bars.__pct || limitPct(code || '', name);
    const n = bars.length;
    // 最后一根若是今日（盘中），上个交易日是 n-2；否则是 n-1
    const today = todayStr();
    const lastDate = String(bars[n - 1].date).replace(/-/g, '');
    const upIdx = lastDate === today ? n - 2 : n - 1;
    if (upIdx < 1) return { tag: '未知', first: false, chg: 0 };
    const prevClose = bars[upIdx - 1].close, close = bars[upIdx].close;
    const chg = prevClose ? (close - prevClose) / prevClose * 100 : 0;
    const isUp = chg >= pct * 0.92;
    const beforeUp = upIdx >= 2 && isLimitBar(bars, upIdx - 1, pct);
    if (isUp && !beforeUp) return { tag: '首板', first: true, chg: Math.round(chg * 100) / 100, date: bars[upIdx].date };
    if (isUp && beforeUp) return { tag: '连板', first: false, chg: Math.round(chg * 100) / 100, date: bars[upIdx].date };
    return { tag: '未涨停', first: false, chg: Math.round(chg * 100) / 100, date: bars[upIdx].date };
  }

  /** 扫描竞价：按"当日开盘价涨幅"筛选（真正的竞价涨幅，盘中不被现价覆盖） */
  async function scan(threshold, progressCb) {
    threshold = threshold == null ? 4 : Number(threshold);
    const pool = typeof Engine !== 'undefined' ? Engine.snapshot().stocks : [];
    if (!pool.length) return { ok: false, msg: '监控池为空' };

    // 1) 拉当前池行情，用开盘价 vs 昨收计算竞价涨幅
    const secids = pool.map(s => (s.code.charAt(0) === '6' ? '1.' : '0.') + s.code);
    const quotes = await API.fetchQuotes(secids);
    const hits = [];
    pool.forEach(s => {
      const q = quotes[s.code];
      if (!q) return;
      // 竞价涨幅 = (今开 - 昨收) / 昨收；开盘价缺失时回退到现价涨跌幅
      const pc = q.prevClose || 0;
      const openPct = (q.open > 0 && pc > 0) ? (q.open - pc) / pc * 100 : q.chg;
      if (openPct > threshold && q.open > 0) {
        hits.push({
          code: s.code, name: s.name || q.name || s.code,
          chg: Math.round(openPct * 100) / 100,   // 竞价涨幅（开盘价口径）
          price: q.price, open: q.open,
          prevClose: pc, curChg: q.chg,           // 现价涨跌幅（盘中参考）
          volRatio: q.volRatio || 0
        });
      }
    });
    hits.sort((a, b) => b.chg - a.chg);

    // 2) 对候选股拉日K，判断上交易日是否首板
    let done = 0;
    await API.mapLimit(hits, 8, async h => {
      try {
        const mkt = h.code.charAt(0) === '6' ? '1' : '0';
        const bars = await API.fetchDaily(h.code, mkt, 10);
        if (bars && bars.length >= 3) {
          bars.__pct = limitPct(h.code, h.name);
          const st = prevDayStatus(bars, h.name, h.code);
          h.prevTag = st.tag; h.prevFirst = st.first;
          h.prevChg = st.chg; h.prevDate = st.date;
        } else {
          h.prevTag = '未知'; h.prevFirst = false;
        }
      } catch (e) { h.prevTag = '未知'; h.prevFirst = false; }
      done++;
      if (progressCb) progressCb(done, hits.length);
    });

    const result = {
      date: todayStr(), ts: Date.now(), threshold,
      poolSource: typeof Engine !== 'undefined' ? Engine.state.poolSource : 'YGC',
      count: hits.length, firstCount: hits.filter(h => h.prevFirst).length,
      list: hits
    };
    save(result);
    return { ok: true, ...result };
  }

  function all() { return load(); }
  function clear() { save(null); }

  function exportCSV() {
    const d = load();
    if (!d || !d.list) return '';
    const rows = ['日期,代码,名称,开盘涨幅%,开盘价,现价,现价涨幅%,昨收,量比,上交易日状态,上交易日涨幅%,状态日期'];
    d.list.forEach(h => rows.push([
      fmtDate(d.date), h.code, '"' + (h.name || '') + '"',
      h.chg, h.open || '', h.price || '', h.curChg == null ? '' : h.curChg,
      h.prevClose || '', h.volRatio || '',
      h.prevTag || '', h.prevChg == null ? '' : h.prevChg, h.prevDate || ''
    ].join(',')));
    return '\ufeff' + rows.join('\r\n');
  }

  return { scan, all, clear, exportCSV, prevDayStatus, limitPct };
})();
