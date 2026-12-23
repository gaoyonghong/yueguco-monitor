/* ============================================================
 * api.js — 行情数据层（v2 异步桥接 + 缓存）
 * 浏览器：fetch（CORS 开放）
 * Android：异步桥接 httpGetAsync（线程池执行，不阻塞 WebView 主线程）
 * ============================================================ */
const API = (() => {

  const EM_FIELDS = 'f2,f3,f4,f5,f6,f8,f10,f12,f14,f15,f16,f17,f18,f20,f21,f22';
  const HAS_NATIVE_ASYNC = typeof window !== 'undefined'
    && window.AndroidBridge && window.AndroidBridge.httpGetAsync;
  const HAS_NATIVE_SYNC = typeof window !== 'undefined'
    && window.AndroidBridge && window.AndroidBridge.httpGet;

  // 异步桥接回调注册表
  const pending = {};
  let cbSeq = 0;
  if (HAS_NATIVE_ASYNC) {
    window.__httpCallback = function (id, text) {
      const cb = pending[id];
      if (cb) { delete pending[id]; cb(text); }
    };
  }

  function nativeGetAsync(url, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const id = 'cb' + (++cbSeq);
      const timer = setTimeout(() => {
        if (pending[id]) { delete pending[id]; reject(new Error('native http timeout')); }
      }, timeout);
      pending[id] = text => { clearTimeout(timer); resolve(text); };
      try {
        window.AndroidBridge.httpGetAsync(url, id);
      } catch (e) {
        clearTimeout(timer); delete pending[id]; reject(e);
      }
    });
  }

  async function getText(url, timeout = 12000) {
    // v41：原生桥接直接按业务超时执行，不再额外加3秒——早盘多源热备要求快速失败切换
    if (HAS_NATIVE_ASYNC) return await nativeGetAsync(url, timeout);
    if (HAS_NATIVE_SYNC) return window.AndroidBridge.httpGet(url); // 降级兼容
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const resp = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return await resp.text();
    } finally {
      clearTimeout(timer);
    }
  }

  async function getJSON(url, timeout = 12000, retries = 2) {
    let lastErr;
    for (let i = 0; i <= retries; i++) {
      try {
        const text = await getText(url, timeout);
        if (!text || !String(text).trim()) throw new Error('empty response');
        return JSON.parse(text);
      } catch (e) {
        lastErr = e;
        if (i < retries) await new Promise(r => setTimeout(r, 400 * (i + 1)));
      }
    }
    throw lastErr;
  }

  /** 轻量TTL缓存：日K/均线一天内复用，避免每次启动重复拉取 */
  const cache = {};
  function cached(key, ttl, producer) {
    const hit = cache[key];
    if (hit && Date.now() - hit.ts < ttl) return Promise.resolve(hit.val);
    return Promise.resolve(producer()).then(val => {
      cache[key] = { ts: Date.now(), val };
      return val;
    });
  }
  function clearCache() { for (const k in cache) delete cache[k]; }

  // v24：分时缓存 TTL 可配置（跟随设置页「分时刷新周期」，默认10s兜底）
  // 设为 0 表示不缓存（1s 刷新时每次都拉实时分时，捕捉当前分钟最新价）
  let minuteCacheTtl = 10 * 1000;
  function setMinuteCacheTtl(ms) {
    minuteCacheTtl = Math.max(0, Number(ms) || 0);
    // 立即清掉旧分时缓存，避免旧 TTL 数据继续命中
    for (const k in cache) if (k.indexOf('m_') === 0 || k.indexOf('mths_') === 0) delete cache[k];
  }

  function txSymbol(code, mkt) { return (mkt === '1' ? 'sh' : 'sz') + code; }

  /* ===== 数据源选择：自动(auto) / 东财(east) / 同花顺(ths) / 腾讯(tx) ===== */
  const DATA_SOURCES = ['auto', 'east', 'ths', 'tx'];
  let dataSource = 'auto';  // v37：默认自动择优
  try {
    const savedCfg = JSON.parse(localStorage.getItem(CONFIG.storageKey) || '{}');
    if (DATA_SOURCES.indexOf(savedCfg.dataSource) >= 0) dataSource = savedCfg.dataSource;
  } catch (e) {}
  function setDataSource(src) {
    if (DATA_SOURCES.indexOf(src) < 0) return;
    dataSource = src;
    try {
      const cfg = JSON.parse(localStorage.getItem(CONFIG.storageKey) || '{}');
      cfg.dataSource = src;
      localStorage.setItem(CONFIG.storageKey, JSON.stringify(cfg));
    } catch (e) {}
    clearCache();
    if (src === 'auto') autoOrder = null;  // 重新探测
  }
  function getDataSource() { return dataSource; }

  /* ---- v37：自动择优——并行探测三源延迟，按最快可用排序，失败自动降级 ---- */
  let autoOrder = null;      // 探测后的优先级，如 ['tx','sina'...]（这里为 east/ths/tx）
  let autoOrderTs = 0;
  let probing = null;
  const PROBE_CODE = '600000', PROBE_MKT = '1';  // 基准股（大盘蓝筹，各源稳定）

  function probeOne(src) {
    const t0 = Date.now();
    let p;
    if (src === 'tx') {
      const sym = 'sh' + PROBE_CODE;
      p = getJSON('https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + sym + '&_=' + Date.now(), 6000, 0)
        .then(j => { const n = j && j.data && j.data[sym]; return (n && n.data && n.data.data && n.data.data.length) ? 1 : 0; });
    } else if (src === 'ths') {
      p = getText('https://d.10jqka.com.cn/v4/time/hs_' + PROBE_CODE + '/last.js?_=' + Date.now(), 6000)
        .then(t => { const o = parseJSONP(t); const n = o && (o['hs_' + PROBE_CODE] || Object.values(o)[0]); return (n && n.data) ? 1 : 0; });
    } else {
      p = getText('https://push2.eastmoney.com/api/qt/stock/trends2/get?secid=1.' + PROBE_CODE
        + '&fields1=f1,f2,f3&fields2=f51,f53&ut=' + EM_UT + '&ndays=1&_=' + Date.now(), 6000)
        .then(t => { const j = JSON.parse(t); return (j && j.data && j.data.trends && j.data.trends.length) ? 1 : 0; });
    }
    return p.then(ok => ({ src, ok: !!ok, ms: Date.now() - t0 })).catch(() => ({ src, ok: false, ms: 99999 }));
  }

  /** 返回自动择优顺序（缓存10分钟）：可用的按延迟升序，不可用的排最后 */
  async function ensureAutoOrder(force) {
    if (!force && autoOrder && Date.now() - autoOrderTs < 10 * 60 * 1000) return autoOrder;
    if (probing) return probing;
    probing = Promise.all(['tx', 'east', 'ths'].map(probeOne)).then(results => {
      const good = results.filter(r => r.ok).sort((a, b) => a.ms - b.ms).map(r => r.src);
      const bad = results.filter(r => !r.ok).map(r => r.src);
      autoOrder = good.concat(bad);
      autoOrderTs = Date.now();
      try { window.__apiProbe = results; } catch (e) {}
      return autoOrder;
    }).catch(() => {
      autoOrder = ['tx', 'east', 'ths'];
      autoOrderTs = Date.now();
      return autoOrder;
    }).then(r => { probing = null; return r; });
    return probing;
  }
  function getAutoOrder() { return (autoOrder || []).slice(); }

  /** 解析JSONP：callback({...}) -> {...} */
  function parseJSONP(text) {
    const s = String(text || '').trim();
    const a = s.indexOf('('), b = s.lastIndexOf(')');
    if (a < 0 || b < 0) return JSON.parse(s);
    return JSON.parse(s.slice(a + 1, b));
  }

  /** 同花顺日K（前复权）：quotebridge_v6_line_hs_XXXXXX_01_last(data) */
  async function fetchDailyTHS(code, mkt, count = 65) {
    const key = 'dths_' + code;
    return cached(key, 2 * 3600 * 1000, async () => {
      const url = 'https://d.10jqka.com.cn/v6/line/hs_' + code + '/01/last.js?_=' + Date.now();
      const text = await getText(url, 10000);
      const obj = parseJSONP(text);
      const data = obj && obj.data;
      if (!data) return [];
      // data 结构: "19910403,43.77,45.30,48.10,30.00,12345,...;..." 或 {hs_xxx:{data:...}}
      let rowsStr = data;
      if (typeof data === 'object') {
        const node = data['hs_' + code] || Object.values(data)[0];
        rowsStr = node && node.data;
      }
      if (!rowsStr || typeof rowsStr !== 'string') return [];
      const rows = rowsStr.split(';').map(r => {
        const p = r.split(',');
        return { date: p[0], open: num(p[1]), high: num(p[2]), low: num(p[3]), close: num(p[4]), volume: num(p[5]) };
      }).filter(x => x.date && x.close > 0);
      return rows.slice(-count);
    });
  }

  /** 同花顺分时：0930,价格,累计成交额,均价,累计成交量;... （v24 缓存跟随分时刷新周期） */
  async function fetchMinuteTHS(code, mkt) {
    const key = 'mths_' + code;
    return cached(key, minuteCacheTtl, async () => {
      const url = 'https://d.10jqka.com.cn/v4/time/hs_' + code + '/last.js?_=' + Date.now();
      const text = await getText(url, 9000);
      const obj = parseJSONP(text);
      const node = obj && (obj['hs_' + code] || Object.values(obj)[0]);
      if (!node || !node.data) return [];
      return String(node.data).split(';').map(line => {
        const p = line.split(',');
        if (p.length < 5) return null;
        const t = p[0];
        return {
          time: t.slice(0,2) + ':' + t.slice(2),
          price: num(p[1]), cumAmt: num(p[2]), avg: num(p[3]), cumVol: num(p[4])
        };
      }).filter(x => x && x.price > 0);
    });
  }

  /** 东财批量行情：多域名轮换，抗限流 */
  const EM_HOSTS = ['push2', 'push2delay', '82.push2', 'push2his'];
  let emHostIdx = 0;
  async function fetchQuotesEM(secids) {
    const host = EM_HOSTS[emHostIdx++ % EM_HOSTS.length];
    const url = 'https://' + host + '.eastmoney.com/api/qt/ulist.np/get'
      + '?fltt=2&invt=2&secids=' + encodeURIComponent(secids.join(','))
      + '&fields=' + EM_FIELDS + '&_=' + Date.now();
    const json = await getJSON(url, 9000, 1);
    if (!json || !json.data || !json.data.diff) throw new Error('empty quotes');
    const out = {};
    json.data.diff.forEach(d => {
      out[d.f12] = {
        code: d.f12, name: d.f14,
        price: num(d.f2), chg: num(d.f3), chgAmt: num(d.f4),
        volume: num(d.f5), amount: num(d.f6), turnover: num(d.f8),
        volRatio: num(d.f10), high: num(d.f15), low: num(d.f16),
        open: num(d.f17), prevClose: num(d.f18), speed: num(d.f22) // 通达信分时涨速(瞬时)
      };
    });
    return out;
  }

  /** v39/v40/v41：行情源不带瞬时涨速字段时用价格滑动窗口自算 speed（%/分钟），
   *  与东财 f22 同口径。v40 起腾讯自算 speed 为唯一权威涨速，不再被东财 f22 覆盖。
   *  v41：早盘(09:30-10:00)切8~20秒短窗口 + 今开基线，3秒即可捕捉急拉，
   *  非早盘维持45~60秒窗口，兼容既有口径与测试。 */
  const txHist = {};                 // code -> [{ts, price}]
  const txWarmed = {};               // code -> 'YYYY-M-D'，分时预热按日执行一次
  const txBaseDay = {};              // code -> 'YYYY-M-D'，开盘基线当日只注入一次
  const txDay = {};                  // code -> 'YYYY-M-D'，跨日清空历史价格点
  let staleTicks = 0;                // 陈旧行情快照计数（数据源健康诊断）
  const TX_HIST_MS = 90 * 1000;      // 仅保留近90秒
  function isEarlySession(ts) {
    const d = ts ? new Date(ts) : new Date();
    const hm = d.getHours() * 100 + d.getMinutes();
    return hm >= 930 && hm <= 1000;
  }
  function dayOpenTs(ts) {
    const d = new Date(ts || Date.now());
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 30, 0).getTime();
  }
  function txSpeed(code, price, ts, open) {
    const d = new Date(ts || Date.now());
    const dayKey = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
    let arr = txHist[code] || [];
    // v42：跨日清空价格窗口，避免停牌/隔日残留点参与涨速计算
    if (txDay[code] && txDay[code] !== dayKey) { arr = []; txHist[code] = arr; }
    txDay[code] = dayKey;
    const early = isEarlySession(ts);
    // 早盘开盘基线：注入今开价(09:30)，首个tick就能算出开盘后急拉，不必等20~45秒积累
    if (early && open > 0 && txBaseDay[code] !== dayKey) {
      txBaseDay[code] = dayKey;
      const t930 = dayOpenTs(ts);
      if (ts - t930 >= 2000 && ts - t930 <= TX_HIST_MS) arr.push({ ts: t930, price: open, base: true });
    }
    while (arr.length && ts - arr[0].ts > TX_HIST_MS) arr.shift();
    let ref = null;
    if (early) {
      // 早盘短窗口：优先8~20秒，首次启动可退到3秒
      for (let i = 0; i < arr.length; i++) { if (ts - arr[i].ts >= 8000) { ref = arr[i]; break; } }
      if (!ref) for (let i = 0; i < arr.length; i++) { if (ts - arr[i].ts >= 3000) { ref = arr[i]; break; } }
    } else {
      // 平时：取45~60秒前的参考点（不足则取最早且距今>=20秒的点）
      for (let i = 0; i < arr.length; i++) { if (ts - arr[i].ts >= 45000) { ref = arr[i]; break; } }
      if (!ref && arr.length) { const first = arr[0]; if (ts - first.ts >= 20000) ref = first; }
    }
    arr.push({ ts, price });
    txHist[code] = arr;
    if (!ref || ref.price <= 0) return 0;
    const dt = ts - ref.ts;
    const dtMin = Math.max(early ? 3000 : 20000, Math.min(early ? 20000 : 90000, dt)) / 60000;
    const dv = price - ref.price;
    // 早盘噪点过滤：跳动不足1分钱或0.08%不视作异动
    if (early && (Math.abs(dv) < 0.02 || Math.abs(dv) / ref.price < 0.0008)) return 0;
    const sp = Math.max(-60, Math.min(60, dv / ref.price * 100 / dtMin));
    return Math.round(sp * 100) / 100;
  }
  /** v40/v42：APP 刚启动、txHist 为空时，用已缓存的腾讯1分钟分时预填近3分钟价格，
   *  让首个 tick 就能产出涨速；v42 按交易日预热，跨日自动重新预热。 */
  function warmTxHist(code, mkt, ts) {
    const d = new Date(ts || Date.now());
    const dayKey = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
    if (txWarmed[code] === dayKey) return;
    const sym = txSymbol(code, mkt);
    const hit = cache['m_' + sym];
    if (!hit || !Array.isArray(hit.val) || hit.val.length < 3) return;
    const pts = hit.val.slice(-4);
    const arr = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p && p.price > 0) arr.push({ ts: ts - (pts.length - 1 - i) * 60000, price: p.price });
    }
    if (arr.length >= 2) { txHist[code] = arr; txWarmed[code] = dayKey; }
  }
  /** v42：仅真实交易时段、行情时间戳落后本季>5分钟时视为停牌/缓存陈旧快照，
   *  此时不用旧价参与涨速计算；盘后与回放不受影响。 */
  function isStaleQuote(ts) {
    if (!ts) return false;
    const d = new Date();
    const hm = d.getHours() * 100 + d.getMinutes();
    const trading = d.getDay() >= 1 && d.getDay() <= 5 &&
      ((hm >= 930 && hm <= 1130) || (hm >= 1300 && hm <= 1500));
    return trading && (Date.now() - ts > 5 * 60 * 1000);
  }
  function parseTxTs(s) {
    // 腾讯字段30：YYYYMMDDHHMMSS
    if (!s || s.length < 14) return Date.now();
    const d = new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8),
      +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14));
    return isFinite(d.getTime()) ? d.getTime() : Date.now();
  }
  function parseSinaTs(dstr, tstr) {
    const s = String(dstr || '') + ' ' + String(tstr || '');
    const m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{1,2}):(\d{1,2})/);
    if (!m) return Date.now();
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    return isFinite(d.getTime()) ? d.getTime() : Date.now();
  }

  /** v41：腾讯批量行情（GBK）—— 三端点热备，任一可用即返回，单端点2.5~3秒快切 */
  const TX_QUOTE_HOSTS = ['http://qt.gtimg.cn/q=', 'https://qt.gtimg.cn/q=', 'https://web.sqt.gtimg.cn/q='];
  let txHostIdx = 0;
  function parseTxQuoteText(text) {
    if (!text || text.indexOf('~') < 0) throw new Error('empty tx quotes');
    const out = {};
    text.split(';').forEach(line => {
      const m = line.match(/v_(sh|sz)(\d{6})="([^"]*)"/);
      if (!m) return;
      const p = m[3].split('~');
      if (p.length < 33) return;
      const code = m[2];
      const price = num(p[3]);
      const ts = parseTxTs(p[30]);
      const open = num(p[5]);
      const stale = isStaleQuote(ts);
      if (stale) staleTicks++;
      else warmTxHist(code, m[1] === 'sh' ? '1' : '0', ts);
      out[code] = {
        code, name: p[1],
        price, prevClose: num(p[4]), open,
        chgAmt: num(p[31]), chg: num(p[32]),
        high: num(p[33]), low: num(p[34]), volume: num(p[36]),
        amount: num(p[37]) * 10000, turnover: num(p[38]), volRatio: num(p[49]),
        speed: stale ? 0 : txSpeed(code, price, ts, open)
      };
    });
    if (!Object.keys(out).length) throw new Error('tx parse empty');
    return out;
  }
  async function fetchQuotesTX(secids) {
    const syms = secids.map(s => (s.indexOf('1.') === 0 ? 'sh' : 'sz') + s.slice(2));
    let lastErr;
    for (let k = 0; k < TX_QUOTE_HOSTS.length; k++) {
      const idx = (txHostIdx + k) % TX_QUOTE_HOSTS.length;
      try {
        const text = await getText(TX_QUOTE_HOSTS[idx] + syms.join(',') + '&_=' + Date.now(), k === 0 ? 3000 : 2500);
        const out = parseTxQuoteText(text);
        txHostIdx = idx;
        return out;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('tx all hosts down');
  }

  /** v41：新浪批量行情备源（GBK，需 finance.sina.com.cn Referer），自算涨速口径同腾讯 */
  function parseSinaQuotes(text) {
    if (!text || text.indexOf('hq_str_') < 0) throw new Error('empty sina quotes');
    const out = {};
    text.split(';').forEach(line => {
      const m = line.match(/var hq_str_(sh|sz)(\d{6})="([^"]*)"/);
      if (!m) return;
      const p = m[3].split(',');
      if (p.length < 32) return;
      const price = num(p[3]);
      if (price <= 0) return;
      const code = m[2], mkt = m[1] === 'sh' ? '1' : '0';
      const prevClose = num(p[2]), open = num(p[1]);
      const ts = parseSinaTs(p[30], p[31]);
      const stale = isStaleQuote(ts);
      if (stale) staleTicks++;
      else warmTxHist(code, mkt, ts);
      out[code] = {
        code, name: p[0], price, prevClose, open,
        chgAmt: round2(price - prevClose), chg: prevClose > 0 ? round2((price - prevClose) / prevClose * 100) : 0,
        high: num(p[4]), low: num(p[5]), volume: num(p[8]) / 100, amount: num(p[9]),
        turnover: 0, volRatio: 0,
        speed: stale ? 0 : txSpeed(code, price, ts, open)
      };
    });
    if (!Object.keys(out).length) throw new Error('sina parse empty');
    return out;
  }
  function round2(v) { return Math.round(v * 100) / 100; }
  async function fetchQuotesSina(secids) {
    const syms = secids.map(s => (s.indexOf('1.') === 0 ? 'sh' : 'sz') + s.slice(2));
    const text = await getText('https://hq.sinajs.cn/list=' + syms.join(',') + '&_=' + Date.now(), 3000);
    return parseSinaQuotes(text);
  }

  /** v40/v41：行情源策略——腾讯三端点主源(自算涨速) → 新浪备源(自算涨速) → 东财兜底(f22)。
   *  东财可用性每60秒用单只基准股低频探测，不打全池触发限流，且绝不覆盖腾讯自算 speed。 */
  const quoteDown = { east: 0, sina: 0 };   // 各源下次可重试时间戳
  const QUOTE_COOLDOWN = 10 * 60 * 1000;
  const EM_PROBE_GAP = 60 * 1000;
  const SRC_FAIL_LIMIT = 3;
  let lastEmProbe = 0;
  const srcFails = { sina: 0 };
  const quoteStats = { primary: 'tx', speedSource: 'tx_calc', lastOk: 0, txFails: 0, emFails: 0 };
  function quoteSourceHealth() {
    return {
      primary: quoteStats.primary,
      speedSource: quoteStats.speedSource,
      txHost: TX_QUOTE_HOSTS[txHostIdx],
      sinaDown: Date.now() < (quoteDown.sina || 0),
      eastDown: Date.now() < (quoteDown.east || 0),
      eastRetryAfter: quoteDown.east || 0,
      earlySession: isEarlySession(),
      staleTicks,
      lastOk: quoteStats.lastOk,
      txFails: quoteStats.txFails,
      emFails: quoteStats.emFails,
      now: Date.now()
    };
  }
  async function fetchQuotes(secids) {
    try {
      const out = await fetchQuotesTX(secids);
      quoteStats.lastOk = Date.now();
      quoteStats.txFails = 0;
      srcFails.sina = 0;
      quoteStats.primary = 'tx';
      quoteStats.speedSource = 'tx_calc';
      // 低频单股探测东财是否恢复（不打全池，避免限流；结果只写健康状态，不改行情与涨速）
      if (Date.now() - lastEmProbe >= EM_PROBE_GAP && Date.now() >= (quoteDown.east || 0)) {
        lastEmProbe = Date.now();
        fetchQuotesEM(['1.000001']).then(() => {
          quoteDown.east = 0;
        }).catch(() => {
          quoteDown.east = Date.now() + QUOTE_COOLDOWN;
          quoteStats.emFails++;
        });
      }
      return out;
    } catch (e) {
      quoteStats.txFails++;
    }
    // 备1：新浪（同口径自算涨速，无f22依赖）
    if (Date.now() >= (quoteDown.sina || 0)) {
      try {
        const out = await fetchQuotesSina(secids);
        quoteStats.primary = 'sina';
        quoteStats.speedSource = 'sina_calc';
        quoteStats.lastOk = Date.now();
        return out;
      } catch (e) {
        if (++srcFails.sina >= SRC_FAIL_LIMIT) {
          quoteDown.sina = Date.now() + QUOTE_COOLDOWN;
          srcFails.sina = 0;
        }
      }
    }
    // 备2：东财（f22 瞬时涨速）
    const out = await fetchQuotesEM(secids);
    quoteDown.east = 0;
    quoteStats.primary = 'em';
    quoteStats.speedSource = 'em_f22';
    quoteStats.lastOk = Date.now();
    return out;
  }

  /** 日K线（前复权），缓存2小时；数据源可选：东财/同花顺/腾讯 */
  function fetchDailyTX(code, mkt, count = 65) {
    const sym = txSymbol(code, mkt);
    return cached('d_' + sym, 2 * 3600 * 1000, async () => {
      const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param='
        + sym + ',day,,,' + count + ',qfq&_=' + Date.now();
      const json = await getJSON(url);
      const node = json.data && json.data[sym];
      if (!node) return [];
      const rows = node.qfqday || node.day || [];
      return rows.map(r => ({
        date: r[0], open: num(r[1]), close: num(r[2]),
        high: num(r[3]), low: num(r[4]), volume: num(r[5])
      }));
    });
  }
  function dailyBySrc(src, code, mkt, count) {
    if (src === 'ths') return fetchDailyTHS(code, mkt, count);
    if (src === 'east') return fetchDailyEM(code, mkt, count);
    return fetchDailyTX(code, mkt, count);
  }
  function fetchDaily(code, mkt, count = 65) {
    if (dataSource !== 'auto') return dailyBySrc(dataSource, code, mkt, count);
    // v37 auto：按探测顺序逐源降级
    return ensureAutoOrder().then(order => {
      let i = 0;
      const next = () => {
        if (i >= order.length) return [];
        const s = order[i++];
        return dailyBySrc(s, code, mkt, count).catch(() => []).then(rows => {
          if (rows && rows.length) return rows;
          return next();
        });
      };
      return next();
    });
  }

  /** 东财日K（push2his kline，前复权） */
  function fetchDailyEM(code, mkt, count = 65) {
    const secid = (mkt === '1' ? '1.' : '0.') + code;
    return cached('dem_' + secid, 2 * 3600 * 1000, async () => {
      // 注意：kline 接口不能带 ut（否则 rc:102 空返回），且必须 klt=101 表示日K
      const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get'
        + '?secid=' + secid + '&fields1=f1,f2,f3,f4,f5,f6'
        + '&fields2=f51,f52,f53,f54,f55,f56,f57&klt=101&fqt=1&end=20500101&lmt=' + count + '&_=' + Date.now();
      const json = await getJSON(url, 10000, 1);
      const d = json && json.data;
      if (!d || !d.klines) return [];
      return d.klines.map(line => {
        const p = String(line).split(',');
        return { date: p[0], open: num(p[1]), close: num(p[2]), high: num(p[3]), low: num(p[4]), volume: num(p[5]) };
      }).filter(x => x.date && x.close > 0);
    });
  }

  /** 腾讯分时（原生实现）；v41：单端点超时收紧到6秒，失败快速降级，避免阻塞早盘快评 */
  function fetchMinuteTX(code, mkt) {
    const sym = txSymbol(code, mkt);
    return cached('m_' + sym, minuteCacheTtl, async () => {
      const url = 'https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + sym + '&_=' + Date.now();
      const json = await getJSON(url, 6000, 0);
      const node = json.data && json.data[sym];
      if (!node || !node.data || !node.data.data) return [];
      return node.data.data.map(line => {
        const p = String(line).trim().split(/\s+/);
        return { time: p[0], price: num(p[1]), cumVol: num(p[2]), cumAmt: num(p[3]) };
      }).filter(x => x.price > 0);
    });
  }

  /** 单源分时分发（不含降级） */
  function minuteBySrc(src, code, mkt) {
    if (src === 'ths') return fetchMinuteTHS(code, mkt);
    if (src === 'east') return fetchMinuteEM(code, mkt);
    return fetchMinuteTX(code, mkt);
  }

  /** 逐分钟分时，缓存跟随「分时刷新周期」；失败自动跨源补齐，保证早盘分时链路不断 */
  function fetchMinute(code, mkt, forceSrc) {
    // v31：详情弹层可独立选源，forceSrc 覆盖全局设置；不传时保持原行为
    const src = forceSrc || dataSource;
    if (src !== 'auto') {
      const order = [src, 'tx', 'ths', 'east'].filter((s, i, a) => a.indexOf(s) === i);
      let i = 0;
      const next = () => {
        if (i >= order.length) return [];
        return minuteBySrc(order[i++], code, mkt).catch(() => []).then(rows => {
          return (rows && rows.length) ? rows : next();
        });
      };
      return next();
    }
    // v37 自动择优：按探测顺序逐源尝试，取首个非空结果
    return ensureAutoOrder().then(order => {
      let i = 0;
      const next = () => {
        if (i >= order.length) return [];
        const s = order[i++];
        return minuteBySrc(s, code, mkt).catch(() => []).then(rows => {
          if (rows && rows.length) return rows;
          return next();  // 该源空/失败 → 降级下一源
        });
      };
      return next();
    });
  }

  const EM_UT = 'fa5fd1943c7b386f172d6893dbfba10b';

  /** 东财分时（trends2）：价格/均价/分钟量/成交额，缓存15秒 */
  function fetchTrends(code, mkt) {
    const secid = (mkt === '1' ? '1.' : '0.') + code;
    const key = 'tr_' + secid;
    return cached(key, 15 * 1000, async () => {
      const url = 'https://push2.eastmoney.com/api/qt/stock/trends2/get'
        + '?fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13'
        + '&fields2=f51,f52,f53,f54,f55,f56,f57,f58'
        + '&ut=' + EM_UT + '&ndays=1&iscr=0&iscca=0&secid=' + secid + '&_=' + Date.now();
      const json = await getJSON(url, 9000);
      const data = json && json.data;
      if (!data || !data.trends || !data.trends.length) return null;
      const points = data.trends.map(line => {
        const p = String(line).split(',');
        return {
          time: (p[0] || '').slice(11) || p[0],
          price: num(p[1]),
          vol: num(p[5]),      // 分钟成交量(手)
          amt: num(p[6]),      // 分钟成交额(元)
          avg: num(p[7]) || num(p[1])  // 均价线
        };
      }).filter(x => x.price > 0);
      return {
        code, mkt, name: data.name || '',
        preClose: num(data.preClose),
        decimal: data.decimal || 2,
        points
      };
    });
  }

  /** v31：东财分钟线（复用 trends2，转成 fetchMinute 结构，供详情弹层强制选东财）
   *  v38修复：trends2 的 vol/amt 是「每分钟增量」，而 calcRise 期望 cumVol/cumAmt 为
   *  「当日累计值」。旧版直接把增量塞进 cumVol，导致 volBoost 分母(5分钟累计差)≈0、
   *  量能倍数虚高到几百倍，急拉判定口径失真；这里按时间顺序累加还原为累计量。 */
  function fetchMinuteEM(code, mkt) {
    return fetchTrends(code, mkt).then(tr => {
      if (!tr || !tr.points || !tr.points.length) return [];
      let cv = 0, ca = 0;
      return tr.points.map(p => {
        cv += (p.vol || 0);
        ca += (p.amt || 0);
        return { time: p.time, price: p.price, cumVol: cv, cumAmt: ca, avg: p.avg || p.price };
      });
    }).catch(() => []);
  }

  /** 东财五档盘口（尽力而为，失败返回 null 由UI降级） */
  function fetchDepth(code, mkt) {
    const secid = (mkt === '1' ? '1.' : '0.') + code;
    return cached('dep_' + secid, 8 * 1000, async () => {
      const fields = 'f43,f44,f45,f46,f47,f48,f60,f168,f169,f170,'
        + 'f19,f20,f17,f18,f15,f16,f13,f14,f11,f12,'
        + 'f39,f40,f37,f38,f35,f36,f33,f34,f31,f32';
      const url = 'https://push2.eastmoney.com/api/qt/stock/get?secid=' + secid
        + '&ut=' + EM_UT + '&fltt=2&invt=2&fields=' + fields + '&_=' + Date.now();
      const json = await getJSON(url, 7000);
      const d = json && json.data;
      if (!d) return null;
      const ask = [
        { p: num(d.f31), v: num(d.f32) }, { p: num(d.f33), v: num(d.f34) },
        { p: num(d.f35), v: num(d.f36) }, { p: num(d.f37), v: num(d.f38) },
        { p: num(d.f39), v: num(d.f40) }
      ];
      const bid = [
        { p: num(d.f19), v: num(d.f20) }, { p: num(d.f17), v: num(d.f18) },
        { p: num(d.f15), v: num(d.f16) }, { p: num(d.f13), v: num(d.f14) },
        { p: num(d.f11), v: num(d.f12) }
      ];
      if (!ask.some(x => x.p > 0) && !bid.some(x => x.p > 0)) return null;
      return { ask, bid, high: num(d.f44), low: num(d.f45), open: num(d.f46),
               prevClose: num(d.f60), turnover: num(d.f168), amount: num(d.f48) };
    });
  }

  /** 个股所属板块列表（东财slist，缓存6小时，板块归属很少变）
   *  返回 [{code,name,chg,mainNet}]，按主力净流入降序 */
  function fetchStockBoards(code, mkt) {
    const secid = (mkt === '1' ? '1.' : '0.') + code;
    return cached('bk_' + secid, 6 * 3600 * 1000, async () => {
      const url = 'https://push2.eastmoney.com/api/qt/slist/get'
        + '?spt=3&fltt=2&invt=2&fields=f12,f13,f14,f3,f62'
        + '&secid=' + secid + '&pn=1&np=1&pz=60&_=' + Date.now();
      const json = await getJSON(url, 9000, 1);
      const data = json && json.data;
      const diff = data && (data.diff || (data.data && data.data.diff));
      if (!diff) return [];
      const arr = (Array.isArray(diff) ? diff : Object.values(diff)).map(d => ({
        code: d.f12, name: d.f14, chg: num(d.f3), mainNet: num(d.f62)
      })).filter(x => x.code);
      return arr.sort((a, b) => b.mainNet - a.mainNet);
    });
  }

  /** 板块行情：涨幅/主力净流入/上涨家数（东财clist单板块，缓存60秒） */
  function fetchBoardQuote(boardCode) {
    return cached('bq_' + boardCode, 60 * 1000, async () => {
      const url = 'https://push2.eastmoney.com/api/qt/stock/get'
        + '?secid=90.' + boardCode + '&ut=' + EM_UT
        + '&fields=f43,f57,f58,f170,f169,f62,f104,f105,f106&_=' + Date.now();
      const json = await getJSON(url, 8000, 1);
      const d = json && json.data;
      if (!d) return null;
      return {
        code: boardCode, name: d.f58 || boardCode,
        price: num(d.f43), chg: num(d.f170), chgAmt: num(d.f169),
        mainNet: num(d.f62), upCount: num(d.f104), downCount: num(d.f105)
      };
    });
  }

  /** 板块内成分股涨幅榜（东财clist，缓存60秒）
   *  用于判定"板块内核心个股同步放量拉升"；v28 增加总市值f20字段 */
  function fetchBoardTopStocks(boardCode, limit = 8) {
    return cached('bt_' + boardCode, 60 * 1000, async () => {
      const url = 'https://push2.eastmoney.com/api/qt/clist/get'
        + '?pn=1&pz=' + limit + '&po=1&fltt=2&invt=2&fid=f3'
        + '&fs=b:' + boardCode
        + '&fields=f12,f14,f2,f3,f10,f62,f20&_=' + Date.now();
      const json = await getJSON(url, 9000, 1);
      const data = json && json.data;
      const diff = data && (data.diff || (data.data && data.data.diff));
      if (!diff) return [];
      return (Array.isArray(diff) ? diff : Object.values(diff)).map(d => ({
        code: d.f12, name: d.f14, price: num(d.f2), chg: num(d.f3),
        volRatio: num(d.f10), mainNet: num(d.f62), marketCap: num(d.f20)
      }));
    });
  }

  /** v28：板块核心大市值个股——按总市值f20降序取前N（缓存60秒）
   *  用于板块预警备注"板块内最先涨停股 + 3个核心大市值个股" */
  function fetchBoardCoreStocks(boardCode, limit = 3) {
    return cached('bc_' + boardCode, 60 * 1000, async () => {
      const url = 'https://push2.eastmoney.com/api/qt/clist/get'
        + '?pn=1&pz=' + limit + '&po=1&fltt=2&invt=2&fid=f20'
        + '&fs=b:' + boardCode
        + '&fields=f12,f14,f2,f3,f20&_=' + Date.now();
      const json = await getJSON(url, 9000, 1);
      const data = json && json.data;
      const diff = data && (data.diff || (data.data && data.data.diff));
      if (!diff) return [];
      return (Array.isArray(diff) ? diff : Object.values(diff)).map(d => ({
        code: d.f12, name: d.f14, price: num(d.f2), chg: num(d.f3), marketCap: num(d.f20)
      }));
    });
  }

  /** 四大指数实时行情：上证/深证成指/创业板指/科创50，缓存15秒 */
  function fetchMajorIndices() {
    return cached('majidx', 15 * 1000, async () => {
      const secids = ['1.000001', '0.399001', '0.399006', '1.000688'];
      const url = 'https://push2.eastmoney.com/api/qt/ulist.np/get'
        + '?fltt=2&invt=2&secids=' + secids.join(',')
        + '&fields=f2,f3,f4,f6,f12,f14&_=' + Date.now();
      const json = await getJSON(url, 9000, 1);
      const diff = json && json.data && json.data.diff;
      if (!diff) return [];
      const order = ['000001', '399001', '399006', '000688'];
      const arr = (Array.isArray(diff) ? diff : Object.values(diff)).map(d => ({
        code: d.f12, name: d.f14, price: num(d.f2), chg: num(d.f3),
        chgAmt: num(d.f4), amount: num(d.f6)
      }));
      return order.map(c => arr.find(x => x.code === c)).filter(Boolean);
    });
  }

  /** 板块列表：type=industry行业 / concept概念，按涨幅排序，缓存60秒
   *  返回 [{code,name,chg,mainNet,upCount,downCount}] */
  function fetchBoardList(type = 'industry', limit = 40) {
    const t = type === 'concept' ? '3' : '2';
    return cached('blist_' + t, 60 * 1000, async () => {
      const url = 'https://push2.eastmoney.com/api/qt/clist/get'
        + '?pn=1&pz=' + limit + '&po=1&np=1&fltt=2&invt=2&fid=f3'
        + '&fs=m:90+t:' + t + '+f:!50'
        + '&fields=f12,f14,f3,f62,f104,f105,f6&_=' + Date.now();
      const json = await getJSON(url, 9000, 1);
      const data = json && json.data;
      const diff = data && (data.diff || (data.data && data.data.diff));
      if (!diff) return [];
      return (Array.isArray(diff) ? diff : Object.values(diff)).map(d => ({
        code: d.f12, name: d.f14, chg: num(d.f3), mainNet: num(d.f62),
        upCount: num(d.f104), downCount: num(d.f105), amount: num(d.f6)
      })).filter(x => x.code);
    });
  }

  /** 指定股票的日K线（含开盘价），用于回填隔日竞价卖收益。
   *  结算是低频关键操作，走专用多源容错：同花顺→腾讯→东财依次尝试，任一成功即可，
   *  不受"数据源选择"影响，避免东财 ut/rc:102 或限流导致"暂无可结算记录"。 */
  async function fetchDailyOpen(code, mkt, count = 10) {
    const sources = [
      () => fetchDailyTHS(code, mkt, count),
      () => {
        const sym = txSymbol(code, mkt);
        return cached('d_' + sym, 2 * 3600 * 1000, async () => {
          const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param='
            + sym + ',day,,,' + count + ',qfq&_=' + Date.now();
          const json = await getJSON(url, 9000, 1);
          const node = json && json.data && json.data[sym];
          if (!node) return [];
          const rows = node.qfqday || node.day || [];
          return rows.map(r => ({ date: r[0], open: num(r[1]), close: num(r[2]),
            high: num(r[3]), low: num(r[4]), volume: num(r[5]) }));
        });
      },
      () => fetchDailyEM(code, mkt, count)
    ];
    for (const src of sources) {
      try {
        const bars = await src();
        if (bars && bars.length >= 2) return bars;
      } catch (e) {}
    }
    return [];
  }

  /** 东财涨停池（当日，按首封时间升序）：用于每日首板记录，缓存30秒
   *  关键：push2ex 必须带 date=YYYYMMDD，否则返回 data:null（rc=102） */
  function today8() {
    const d = new Date();
    return '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }
  async function fetchLimitUpPoolEM(includeAll) {
    const url = 'https://push2ex.eastmoney.com/getTopicZTPool'
      + '?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt'
      + '&Pageindex=0&pagesize=600&sort=fbt:asc&date=' + today8() + '&_=' + Date.now();
    const json = await getJSON(url, 10000, 1);
    const data = json && json.data;
    if (!data || !data.pool || !data.pool.length) return null;
    const list = data.pool.map(p => ({
      code: p.c, name: p.n,
      firstTime: fmtFbt(p.fbt),        // 首封时间 HH:MM:SS
      lastTime: fmtFbt(p.lbt),         // 最后封板时间
      fund: num(p.fund),               // 封单额
      boardCount: num(p.zbc),          // 开板次数
      boards: num(p.lbc),              // 连板数(1=首板)
      theme: p.hybk || '',             // 行业板块
      chg: num(p.zdp)
    }));
    return {
      date: String(data.qdate || today8()),
      list: includeAll ? list : list.filter(x => x.boards <= 1),
      source: '东财'
    };
  }

  /** 同花顺涨停池备用（data.10jqka.com.cn/dataapi/limit_up/limit_up_pool） */
  async function fetchLimitUpPoolTHS() {
    const fields = '199112,10,301,123,13,';
    const url = 'https://data.10jqka.com.cn/dataapi/limit_up/limit_up_pool'
      + '?page=1&limit=300&field=' + encodeURIComponent(fields)
      + '&filter=HS,GEM2STAR&order_field=199112&order_type=0&date=' + today8() + '&_=' + Date.now();
    const json = await getJSON(url, 10000, 1);
    const info = json && json.data && json.data.info;
    if (!info || !info.length) return null;
    const list = info.map(p => {
      const code = p.code;
      let firstTime = '--:--:--';
      const ft = p[199112] || p.fbt || p.first_time;
      if (ft != null && ft !== '-') firstTime = fmtFbt(typeof ft === 'number' ? ft : String(ft).replace(/:/g, ''));
      return {
        code, name: p.name || code,
        firstTime, lastTime: firstTime,
        fund: num(p[10] || p.fund), boardCount: num(p[123] || p.zbc),
        boards: num(p[301] || p.lbc) || 1,
        theme: p[13] || p.hybk || '', chg: num(p[199112] ? p.zdp : p.zdp)
      };
    });
    return { date: today8(), list: list.filter(x => x.boards <= 1), source: '同花顺' };
  }

  /** 涨停池：东财优先，失败切同花顺；缓存30秒 */
  function fetchLimitUpPool() {
    return cached('ztpool', 30 * 1000, async () => {
      try {
        const r = await fetchLimitUpPoolEM();
        if (r && r.list.length) return r;
      } catch (e) {}
      try {
        const r = await fetchLimitUpPoolTHS();
        if (r && r.list.length) return r;
      } catch (e) {}
      return { date: today8(), list: [], source: 'none' };
    });
  }
  function fmtFbt(v) {
    const s = String(v || '').padStart(6, '0');
    return s.slice(0, 2) + ':' + s.slice(2, 4) + ':' + s.slice(4, 6);
  }

  /* ==================== 开盘啦：涨停原因 + 关联题材板块 ====================
   * 接口：apphwhq.longhuvip.com/w1/api/index.php?a=GetPlateInfo_w38&c=DailyLimitResumption
   * 支持 GET，但必须带移动端 UA（Java 桥接端已针对 longhuvip 设置 Dalvik UA）。
   * 返回按题材板块分组，每只股数组字段：
   *   0代码 1名称 4涨幅 9连板描述 11概念标签 16主题 17涨停原因
   * 用途：查个股「上次涨停原因」→ 分析最关联板块 → 作为板块共振联动的监控板块
   * ==================================================================== */
  const KPL_REASON_KEY = 'ygc_kpl_reason_v1';
  function kplDate(offsetDays) {
    const d = new Date();
    d.setDate(d.getDate() - (offsetDays || 0));
    return '' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
      + '-' + String(d.getDate()).padStart(2, '0');
  }
  function uuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }
  /** 拉某交易日开盘啦「涨停原因板块榜」，返回 {list:[{boardName,boardCode,stocks:[...]}]} */
  async function fetchKplReasonDay(dateStr) {
    const q = [
      'a=GetPlateInfo_w38', 'st=200', 'c=DailyLimitResumption',
      'PhoneOSNew=1', 'DeviceID=' + uuid(), 'VerSion=5.21.0.2',
      'Index=0', 'apiv=w42', 'Day=' + dateStr, '_=' + Date.now()
    ].join('&');
    const url = 'https://apphwhq.longhuvip.com/w1/api/index.php?' + q;
    const json = await getJSON(url, 12000, 1);
    const list = json && json.list;
    if (!list || !list.length) return [];
    return list.map(b => {
      const stocks = (b.StockList || []).map(row => {
        const s = row || [];
        return {
          code: s[0], name: s[1], chg: num(s[4]),
          boardDesc: s[9] || '', tags: s[11] || '',
          theme: s[16] || b.ZSName || '', reason: s[17] || ''
        };
      }).filter(x => x.code);
      return {
        boardCode: b.ZSCode || '', boardName: b.ZSName || '',
        explain: b.TCExplain || '', stocks
      };
    });
  }

  /** 个股涨停原因档：code -> {date,theme,reason,tags,boardName,boardCode,boardDesc}
   *  取最近 1 个交易日；若某股当日未涨停，回溯最近 N 个交易日补齐（低频，缓存6小时）。 */
  async function fetchKplReasons(backDays = 5) {
    return cached('kpl_reasons_' + backDays, 6 * 3600 * 1000, async () => {
      const map = {};
      const days = [];
      for (let i = 0; i < backDays; i++) days.push(kplDate(i));
      const results = await mapLimit(days, 3, async d => {
        try { return { date: d, boards: await fetchKplReasonDay(d) }; }
        catch (e) { return { date: d, boards: [] }; }
      });
      // 从旧到新覆盖，保证 code 最终保存的是「最近一次」涨停记录
      results.slice().reverse().forEach(r => {
        if (!r || !r.boards) return;
        r.boards.forEach(b => {
          (b.stocks || []).forEach(s => {
            map[s.code] = {
              date: r.date, theme: s.theme, reason: s.reason, tags: s.tags,
              boardName: b.boardName, boardCode: b.boardCode,
              boardDesc: s.boardDesc,
              // 该股涨停时所属题材板块在全部涨停股中的家数（题材强度参考）
              boardLimitCount: b.stocks.length
            };
          });
        });
      });
      return map;
    });
  }

  /* ==================== 复盘专用数据（天誉年框架 / 开盘啦维度） ==================== */

  /** 全量涨停梯队（含连板 2/3/4...板），用于复盘"涨停天梯 / 连板高度 / 梯队完整度" */
  function fetchLimitUpLadder() {
    return cached('zt_ladder', 60 * 1000, async () => {
      try {
        const r = await fetchLimitUpPoolEM(true); // includeAll
        if (r && r.list.length) return r;
      } catch (e) {}
      return { date: today8(), list: [], source: 'none' };
    });
  }

  /** v40：东财权威跌停池（push2ex/getTopicDTPool，sort 必须 zdp:asc，tc 为跌停总家数） */
  async function fetchLimitDownPoolEM() {
    const url = 'https://push2ex.eastmoney.com/getTopicDTPool'
      + '?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt'
      + '&Pageindex=0&pagesize=600&sort=zdp:asc&date=' + today8() + '&_=' + Date.now();
    const json = await getJSON(url, 10000, 1);
    const data = json && json.data;
    if (!data || !data.pool || !data.pool.length) return null;
    const list = data.pool.map(p => ({
      code: p.c, name: p.n, chg: num(p.zdp), amount: num(p.amount)
    }));
    const count = isFinite(data.tc) ? num(data.tc) : list.length;
    return { date: String(data.qdate || today8()), count, list, source: '东财跌停池' };
  }

  /** v40：全市场涨跌家数 + 涨跌停家数，缓存60秒。
   *  旧版 clist pz=6000 被服务端强制截断为100条（只含涨幅榜前100），跌停数恒为0。
   *  新版：涨跌停家数取 push2ex 权威涨跌停池 tc；涨跌家数取行业板块 f104/f105/f106 汇总；
   *  东财异常时用新浪涨跌幅榜首屏按板块涨跌停幅度兜底。未知字段返回 null 而非 0。 */
  function fetchBreadth() {
    return cached('breadth', 60 * 1000, async () => {
      const res = { up: null, down: null, flat: null, limitUp: null, limitDown: null,
        total: null, source: 'none', limitDownSource: 'none' };
      // 1) 权威跌停池（与涨停梯队同一服务 push2ex，稳定）
      let dtPool = null;
      try { dtPool = await fetchLimitDownPoolEM(); } catch (e) {}
      if (dtPool) {
        res.limitDown = dtPool.count;
        res.limitDownSource = dtPool.source;
      }
      // 2) 涨停数复用已缓存的涨停梯队
      try {
        const ladder = await fetchLimitUpLadder();
        if (ladder && ladder.list && ladder.list.length) res.limitUp = ladder.list.length;
      } catch (e) {}
      // 3) 全市场涨跌家数：行业板块汇总（1个请求，f104涨/f105跌/f106平）
      try {
        const u = 'https://push2.eastmoney.com/api/qt/clist/get'
          + '?pn=1&pz=100&po=1&np=1&fltt=2&invt=2&fid=f3'
          + '&fs=m:90+t:2&fields=f3,f12,f14,f104,f105,f106&_=' + Date.now();
        const j = await getJSON(u, 8000, 0);
        const diff = j && j.data && j.data.diff;
        const arr = diff ? (Array.isArray(diff) ? diff : Object.values(diff)) : [];
        if (arr.length) {
          res.up = arr.reduce((a, x) => a + (num(x.f104) || 0), 0);
          res.down = arr.reduce((a, x) => a + (num(x.f105) || 0), 0);
          res.flat = arr.reduce((a, x) => a + (num(x.f106) || 0), 0);
          res.total = res.up + res.down + res.flat;
          res.source = '东财板块汇总';
        }
      } catch (e) {}
      // 4) 新浪兜底：涨跌幅榜首屏按板块涨跌停幅度统计（东财 push2ex 不可用时）
      if (res.limitDown == null) {
        try {
          const boardPct = (sym, name) => {
            const code = String(sym || '');
            if (code.indexOf('bj') === 0 || /^(8|4|92)/.test(code.slice(2))) return 30;
            if (/^(sz30|sh688|sh689)/.test(code)) return 20;
            if (String(name || '').toUpperCase().indexOf('ST') >= 0) return 5;
            return 10;
          };
          const sinaTop = async (asc) => {
            const su = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData'
              + '?page=1&num=100&sort=changepercent&asc=' + asc + '&node=hs_a&symbol=&_s_r_a=init&_=' + Date.now();
            const t = await getText(su, 9000);
            return t ? (JSON.parse(t) || []) : [];
          };
          const dn = await sinaTop(1);
          res.limitDown = dn.filter(r => num(r.changepercent) <= -boardPct(r.symbol, r.name) + 0.4).length;
          res.limitDownSource = '新浪跌幅榜';
          if (res.limitUp == null) {
            const up = await sinaTop(0);
            res.limitUp = up.filter(r => num(r.changepercent) >= boardPct(r.symbol, r.name) - 0.4).length;
          }
        } catch (e) {}
      }
      if (res.limitDownSource === '东财跌停池' || res.limitDownSource === '新浪跌幅榜') {
        if (res.source === 'none') res.source = res.limitDownSource;
      }
      return res;
    });
  }

  /** 涨停原因/题材分类：基于涨停池 theme 字段聚类（东财 hybk 行业板块名），无需额外接口 */
  function clusterThemes(ladder) {
    const map = {};
    (ladder && ladder.list || []).forEach(s => {
      const t = s.theme || '其他';
      if (!map[t]) map[t] = { theme: t, count: 0, stocks: [], maxBoards: 0, earliest: '99:99:99' };
      const g = map[t];
      g.count++;
      g.maxBoards = Math.max(g.maxBoards, s.boards || 1);
      if (s.firstTime && s.firstTime < g.earliest) g.earliest = s.firstTime;
      g.stocks.push(s);
    });
    return Object.values(map).sort((a, b) =>
      b.maxBoards - a.maxBoards || b.count - a.count || a.earliest.localeCompare(b.earliest));
  }

  /** 上证指数日K线（20日均线）：腾讯主源(稳定) + 东财备用；空结果不缓存，避免MA20永久为0 */
  async function fetchIndexDaily(count = 30) {
    // 注意：不能把空数组缓存2小时——否则首次限流失败后MA20永远显示0。
    // 这里手动管理缓存：仅成功拿到>=20根才写入。
    const hit = cache['idx'];
    if (hit && Date.now() - hit.ts < 2 * 3600 * 1000 && hit.val && hit.val.length >= 20) {
      return hit.val;
    }
    let bars = [];
    // 主源：腾讯 ifzq（纯数字JSON，稳定，不受GBK影响）
    try {
      const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param='
        + 'sh000001,day,,,' + count + ',qfq&_=' + Date.now();
      const json = await getJSON(url, 9000, 1);
      const node = json && json.data && json.data.sh000001;
      if (node) {
        const rows = node.qfqday || node.day || [];
        if (rows.length >= 20) bars = rows.map(r => ({ date: r[0], close: num(r[2]) }));
      }
    } catch (e) {}
    // 备用：东财 push2his（必须带 klt=101，不能带 ut，否则 rc:102 空返回）
    if (!bars.length) {
      try {
        const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get'
          + '?secid=1.000001&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56'
          + '&klt=101&fqt=1&end=20500101&lmt=' + count + '&_=' + Date.now();
        const json = await getJSON(url, 9000, 1);
        const kl = json && json.data && json.data.klines;
        if (kl && kl.length >= 20) {
          bars = kl.map(line => {
            const p = String(line).split(',');
            return { date: p[0], close: num(p[2]) };
          });
        }
      } catch (e) {}
    }
    // 仅成功才缓存；失败返回空但不写入，下次tick可重试
    if (bars.length >= 20) cache['idx'] = { ts: Date.now(), val: bars };
    return bars;
  }

  function num(v) { const n = parseFloat(v); return isFinite(n) ? n : 0; }

  /** 并发受限的批量拉取 */
  async function mapLimit(items, limit, worker, onProgress) {
    const results = new Array(items.length);
    let idx = 0, done = 0;
    async function run() {
      while (idx < items.length) {
        const i = idx++;
        try { results[i] = await worker(items[i], i); } catch (e) { results[i] = null; }
        done++;
        if (onProgress) onProgress(done, items.length);
      }
    }
    const workers = Array.from({ length: Math.min(limit, items.length) }, () => run());
    await Promise.all(workers);
    return results;
  }

  /* ===== v33：通达信桥接（tdx_bridge）——股池同步 / 选股公式预警信号 ===== */
  /** 规范化桥接地址：确保 http:// 前缀、无尾斜杠 */
  function normBridgeUrl(url) {
    let u = String(url || '').trim().replace(/\/+$/, '');
    if (u && !/^https?:\/\//i.test(u)) u = 'http://' + u;
    return u;
  }
  /** 拉取通达信自定义板块成分（用于股池同步，含删减） */
  async function fetchTdxPool(baseUrl, block) {
    const u = normBridgeUrl(baseUrl);
    if (!u) throw new Error('未配置桥接地址');
    const j = await getJSON(u + '/pool?block=' + encodeURIComponent(block || 'YGC') + '&t=' + Date.now(), 8000, 1);
    if (!j || !Array.isArray(j.stocks)) throw new Error('桥接返回格式异常');
    return j;
  }
  /** 拉取全部板块列表 */
  async function fetchTdxBlocks(baseUrl) {
    const u = normBridgeUrl(baseUrl);
    if (!u) throw new Error('未配置桥接地址');
    const j = await getJSON(u + '/blocks?t=' + Date.now(), 8000, 1);
    return (j && j.blocks) || [];
  }
  /** 拉取通达信选股/预警公式信号（bridge.py 的 /signals，seq 递增） */
  async function fetchTdxSignals(baseUrl) {
    const u = normBridgeUrl(baseUrl);
    if (!u) throw new Error('未配置桥接地址');
    const j = await getJSON(u + '/signals?t=' + Date.now(), 8000, 1);
    return { seq: (j && j.seq) || 0, signals: (j && j.signals) || [] };
  }

  return {
    fetchQuotes, fetchDaily, fetchMinute, fetchMinuteEM, fetchIndexDaily, fetchTrends, fetchDepth,
    fetchTdxPool, fetchTdxBlocks, fetchTdxSignals, normBridgeUrl,
    fetchStockBoards, fetchBoardQuote, fetchBoardTopStocks, fetchBoardCoreStocks, fetchLimitUpPool, fetchDailyOpen,
    fetchMajorIndices, fetchBoardList,
    fetchLimitUpLadder, fetchLimitDownPoolEM, fetchBreadth, clusterThemes,
    fetchKplReasonDay, fetchKplReasons,
    setDataSource, getDataSource, setMinuteCacheTtl, getAutoOrder, ensureAutoOrder, quoteSourceHealth,
    isEarlySession, txSpeed, mapLimit, txSymbol, clearCache, today8,
    get mode() { return HAS_NATIVE_ASYNC ? 'native-async' : (HAS_NATIVE_SYNC ? 'native-sync' : 'fetch'); }
  };
})();
