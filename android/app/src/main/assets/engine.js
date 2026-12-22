/* ============================================================
 * engine.js — 监控引擎（v2 异步化 + 缓存 + 日志）
 * 条件并行判定 · 快速拉升识别 · 预警分级去重 · 全量日志
 * ============================================================ */
const Engine = (() => {

  const S = {
    running: false,
    autoStart: false,       // 是否在上次会话中处于监控中（持久化，重进自动恢复）
    rules: {},
    ruleModes: {},          // 每条条件独立的关系：code -> 'OR'（默认）/ 'AND'
    thresholds: {},
    conditionMode: 'OR',    // 全局按钮状态：全部OR=灰 / 全部AND=蓝（点击批量设置）
    riseSource: 'min1',     // 快速拉升涨速口径：tx / min1 / min2 / min3（v22 默认 min1：对脉冲板反应最快）
    poolSource: 'YGC',      // 当前通达信板块key（默认月股池）
    customPool: [],         // 手动追加的股票（叠加到当前板块）
    syncedPool: null,       // v33：从通达信桥接同步的板块成分 {block, name, stocks, updated}（覆盖内置，保留删减）
    bridgeUrl: '',          // v33：PC 端 tdx_bridge 地址
    bridgePoolBlock: 'YGC', // v33：同步的板块key
    bridgePoolSync: 1,      // v33：桥接股池覆盖内置开关
    bridgeLastSync: 0,      // v33：上次同步时间戳
    tdxSignalSeq: 0,        // v33：已处理的通达信公式信号 seq（只处理更大的）
    quotes: {},        // 实时行情
    daily: {},         // 日K线
    minute: {},        // 分时
    index: { price: 0, chg: 0, ma20: 0, above: false, up: false, ok: false },
    majorIndices: [],  // 四大指数行情
    indicators: {},    // code -> {pos60, ma20, bias, high60, low60}
    minuteInterval: CONFIG.poll.minuteMs,  // 分时刷新周期(ms)，设置页可选，独立于行情轮询
    boards: {},        // code -> 所属板块列表（缓存）
    reasonMap: {},     // code -> 上次涨停原因/最关联板块（开盘啦，低频刷新）
    boardQuotes: {},   // boardCode -> {chg, mainNet, upCount, top:[...]}
    sellBoardLian: {}, // 首板卖出监控：待卖股 code -> {lian, board, coreUp}
    boardWatch: { industry: [], concept: [], kpl: [] },  // 板块监控：行业/概念涨幅榜 + v27开盘啦题材榜
    boardAlerts: [],   // 板块级预警
    alerts: [],
    alertKeys: {},     // 去重（持久化）
    alertEarlyKeys: {},// v42：记录上次告警是否发生在早盘，避免10:00冷却悬崖
    sealArmed: {},     // v42：开板→回封重新武装，允许新触板独立预警
    sealRiskState: {}, // v26：code -> 当前封板风险等级（每轮 evalStock 刷新），供买入过滤拦截
    riskLocked: {},    // v38：code -> 首次触板瞬间的风险快照（锁定后不再随盘中数据漂移）
    ticking: false,    // 互斥锁：防止异步重入
    tickPending: false,// v31：原生唤醒撞上互斥锁时排队，上一轮结束后补跑（防漏报）
    stats: { scanned: 0, alertsToday: 0, candidates: 0, startTime: 0, lastTickMs: 0, tickCount: 0, lastQuoteTs: 0, quoteFails: 0 },
    timers: {},
    lastDailyLoad: 0,
    callbacks: { update: [], alert: [], status: [], log: [] }
  };

  const DAILY_CACHE_KEY = 'ygc_daily_indicators_v2';
  const ALERT_CACHE_KEY = 'ygc_alert_history_v1';

  /** 当前生效股池：通达信自定义板块 + 手动追加 */
  function activePool() {
    const blk = (typeof TDX_BLOCKS !== 'undefined' && TDX_BLOCKS.blocks || [])
      .find(b => b.key === S.poolSource);
    // v33：若已桥接同步了当前板块，用同步成分覆盖内置（保留通达信端的删减）
    let source;
    if (S.bridgePoolSync && S.syncedPool && S.syncedPool.block === S.poolSource && S.syncedPool.stocks.length) {
      source = S.syncedPool.stocks;
    } else {
      source = blk ? blk.stocks : (TDX_BLOCKS_BLOCK_FALLBACK());
    }
    const merged = source.map(s => ({ code: s.code, name: s.name || '', secid: s.secid, mkt: s.mkt }));
    (S.customPool || []).forEach(s => {
      if (!merged.some(x => x.code === s.code)) merged.push(s);
    });
    return merged;
  }
  function TDX_BLOCKS_BLOCK_FALLBACK() { return POOL; }

  function on(evt, cb) { if (S.callbacks[evt]) S.callbacks[evt].push(cb); }
  function emit(evt, data) { (S.callbacks[evt] || []).forEach(f => { try { f(data); } catch (e) { console.warn(e); } }); }

  /* ---------- 配置 ---------- */
  function loadConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(CONFIG.storageKey) || '{}');
      S.rules = {}; S.ruleModes = {};
      const legacyMode = saved.conditionMode === 'AND' ? 'AND' : 'OR';
      CONFIG.rules.forEach(r => {
        S.rules[r.id] = (saved.rules && typeof saved.rules[r.id] === 'boolean') ? saved.rules[r.id] : r.on;
        // 兼容旧版：无逐条 mode 时继承旧全局 conditionMode；全新安装用规则各自的 mode（默认OR）
        const sm = saved.ruleModes && saved.ruleModes[r.id];
        S.ruleModes[r.id] = (sm === 'AND' || sm === 'OR') ? sm
          : (saved.conditionMode ? legacyMode : (r.mode || 'OR'));
      });
      S.thresholds = Object.assign({}, CONFIG.thresholds, saved.thresholds || {});
      S.conditionMode = CONFIG.rules.every(r => S.ruleModes[r.id] === 'AND') ? 'AND' : 'OR';
      // v22 一次性迁移：老用户 localStorage 里存着旧口径(min3)/旧轮询(5s)，
      // 首次升级时强制套用 v22 推荐默认值，之后尊重用户手动修改
      const migrate = (saved.settingsVer || 0) < 22;
      S.riseSource = migrate ? CONFIG.riseSource
        : (['tx', 'min1', 'min2', 'min3'].indexOf(saved.riseSource) >= 0 ? saved.riseSource : CONFIG.riseSource);
      S.poolSource = saved.poolSource || 'YGC';
      S.customPool = Array.isArray(saved.customPool) ? saved.customPool : [];
      // v33：桥接配置 + 同步股池快照（重进APP仍保留上次同步结果）
      S.bridgeUrl = saved.bridgeUrl || CONFIG.bridgeUrl || '';
      S.bridgePoolBlock = saved.bridgePoolBlock || CONFIG.bridgePoolBlock || 'YGC';
      S.bridgePoolSync = saved.bridgePoolSync != null ? saved.bridgePoolSync : (CONFIG.bridgePoolSync != null ? CONFIG.bridgePoolSync : 1);
      S.syncedPool = saved.syncedPool && Array.isArray(saved.syncedPool.stocks) ? saved.syncedPool : null;
      S.bridgeLastSync = Number(saved.bridgeLastSync) || 0;
      S.tdxSignalSeq = Number(saved.tdxSignalSeq) || 0;
      S.pollInterval = migrate ? CONFIG.poll.quoteMs : (saved.pollInterval || CONFIG.poll.quoteMs);
      // v24：分时刷新周期（新字段，老用户无此值默认1s，与设置页选项对齐）
      const mi = Number(saved.minuteInterval);
      S.minuteInterval = [1000, 2000, 3000, 5000, 10000, 15000].indexOf(mi) >= 0 ? mi : CONFIG.poll.minuteMs;
      S.autoStart = saved.autoStart === true;   // 恢复上次监控开关状态
      S.settingsVer = 24;
    } catch (e) {
      S.rules = {}; S.ruleModes = {};
      CONFIG.rules.forEach(r => { S.rules[r.id] = r.on; S.ruleModes[r.id] = r.mode || 'OR'; });
      S.thresholds = Object.assign({}, CONFIG.thresholds);
      S.conditionMode = CONFIG.conditionMode || 'OR';
      S.riseSource = CONFIG.riseSource || 'min1';
      S.pollInterval = CONFIG.poll.quoteMs;
      S.minuteInterval = CONFIG.poll.minuteMs;
      S.bridgeUrl = CONFIG.bridgeUrl || '';
      S.bridgePoolBlock = CONFIG.bridgePoolBlock || 'YGC';
      S.bridgePoolSync = CONFIG.bridgePoolSync != null ? CONFIG.bridgePoolSync : 1;
      S.syncedPool = null; S.bridgeLastSync = 0; S.tdxSignalSeq = 0;
      S.settingsVer = 24;
      S.autoStart = false;
    }
  }
  function saveConfig() {
    try {
      const cfg = JSON.parse(localStorage.getItem(CONFIG.storageKey) || '{}');
      cfg.rules = S.rules; cfg.ruleModes = S.ruleModes; cfg.thresholds = S.thresholds;
      cfg.conditionMode = S.conditionMode; cfg.riseSource = S.riseSource;
      cfg.poolSource = S.poolSource; cfg.customPool = S.customPool;
      // v33：桥接配置 + 同步股池快照
      cfg.bridgeUrl = S.bridgeUrl; cfg.bridgePoolBlock = S.bridgePoolBlock;
      cfg.bridgePoolSync = S.bridgePoolSync; cfg.syncedPool = S.syncedPool;
      cfg.bridgeLastSync = S.bridgeLastSync; cfg.tdxSignalSeq = S.tdxSignalSeq;
      cfg.pollInterval = S.pollInterval;
      cfg.minuteInterval = S.minuteInterval;   // v24 分时刷新周期
      cfg.settingsVer = S.settingsVer || 24;   // 配置迁移标记
      cfg.autoStart = S.autoStart;   // 持久化监控开关，重进自动恢复
      localStorage.setItem(CONFIG.storageKey, JSON.stringify(cfg));
      // 同步数据源设置到API（共用同一配置键）
      if (typeof API !== 'undefined' && API.getDataSource() && !cfg.dataSource) {
        cfg.dataSource = API.getDataSource();
        localStorage.setItem(CONFIG.storageKey, JSON.stringify(cfg));
      }
    } catch (e) {}
  }

  /* ---------- 股池切换 ---------- */
  function setPoolSource(key) {
    const blk = (typeof TDX_BLOCKS !== 'undefined' && TDX_BLOCKS.blocks || []).find(b => b.key === key);
    if (!blk && key !== 'YGC') return;
    S.poolSource = key;
    saveConfig();
    logEvent('system', '监控板块切换：' + (blk ? blk.name + ' ' + blk.count + '只' : key));
    S.quotes = {}; S.indicators = {}; S.minute = {};
    emit('update', snapshot());
  }
  function addCustomStock(code, name) {
    code = String(code || '').trim();
    if (!/^\d{6}$/.test(code)) return { ok: false, msg: '请输入6位股票代码' };
    if (S.customPool.some(s => s.code === code)) return { ok: false, msg: '该股已在自选池' };
    const mkt = code.charAt(0) === '6' ? '1' : '0';
    S.customPool.push({ code, name: name || code, secid: mkt + '.' + code, mkt });
    saveConfig();
    logEvent('system', '自选股池新增：' + code + ' ' + (name || ''));
    emit('update', snapshot());
    return { ok: true, msg: '已添加 ' + code };
  }
  function removeCustomStock(code) {
    S.customPool = S.customPool.filter(s => s.code !== code);
    saveConfig();
    logEvent('system', '自选股池移除：' + code);
    emit('update', snapshot());
  }
  /* ---------- v33：通达信桥接（股池同步 / 选股公式信号） ---------- */
  function setBridgeUrl(url) {
    S.bridgeUrl = String(url || '').trim();
    saveConfig();
    logEvent('system', '通达信桥接地址已' + (S.bridgeUrl ? '设置：' + S.bridgeUrl : '清空'));
    emit('update', snapshot());
  }
  function setBridgePoolBlock(block) {
    S.bridgePoolBlock = String(block || 'YGC');
    saveConfig();
    logEvent('system', '桥接同步板块设为：' + S.bridgePoolBlock);
    emit('update', snapshot());
  }
  /** 从 bridge.py 拉取通达信板块，覆盖当前监控股池（保留删减）。返回 {ok,msg,added,removed,count} */
  async function syncPoolFromTdx() {
    if (!S.bridgeUrl) return { ok: false, msg: '请先在设置页填写通达信桥接地址' };
    if (typeof API === 'undefined' || !API.fetchTdxPool) return { ok: false, msg: '当前版本不支持桥接同步' };
    try {
      const j = await API.fetchTdxPool(S.bridgeUrl, S.bridgePoolBlock);
      const incoming = j.stocks.map(s => ({ code: s.code, name: s.name || '', secid: s.secid || ((s.mkt || '0') + '.' + s.code), mkt: s.mkt || (s.code.charAt(0) === '6' ? '1' : '0') }));
      // 首次同步以内置板块为对比基准，让用户看到"相比内置新增/移除多少"
      let prev;
      if (S.syncedPool && S.syncedPool.block === S.bridgePoolBlock) {
        prev = S.syncedPool.stocks;
      } else {
        const blk = (typeof TDX_BLOCKS !== 'undefined' && TDX_BLOCKS.blocks || []).find(b => b.key === S.bridgePoolBlock);
        prev = blk ? blk.stocks : [];
      }
      const prevCodes = new Set(prev.map(s => s.code));
      const newCodes = new Set(incoming.map(s => s.code));
      let added = 0, removed = 0;
      incoming.forEach(s => { if (!prevCodes.has(s.code)) added++; });
      prev.forEach(s => { if (!newCodes.has(s.code)) removed++; });
      S.syncedPool = { block: S.bridgePoolBlock, name: j.name || S.bridgePoolBlock, stocks: incoming, updated: j.updated || new Date().toISOString() };
      S.bridgeLastSync = Date.now();
      // 同步股池即为当前监控板块
      S.poolSource = S.bridgePoolBlock;
      S.quotes = {}; S.indicators = {}; S.minute = {};
      saveConfig();
      logEvent('system', '通达信股池同步：' + S.bridgePoolBlock + ' ' + incoming.length + '只（+' + added + '/-' + removed + '）');
      emit('update', snapshot());
      return { ok: true, msg: '已同步 ' + incoming.length + ' 只（新增' + added + ' / 移除' + removed + '）', added, removed, count: incoming.length };
    } catch (e) {
      const msg = '同步失败：' + (e && e.message || '网络/桥接异常');
      logEvent('system', msg);
      return { ok: false, msg };
    }
  }
  /** 恢复使用APP内置股池（清除桥接同步快照） */
  function restoreBuiltinPool() {
    S.syncedPool = null; S.bridgeLastSync = 0;
    saveConfig();
    logEvent('system', '已恢复APP内置股池');
    emit('update', snapshot());
  }
  /** 拉取通达信公式预警信号（只处理 seq 更大的），转成 alert 注入 */
  async function pullTdxSignals() {
    if (!S.bridgeUrl || typeof API === 'undefined' || !API.fetchTdxSignals) return 0;
    try {
      const r = await API.fetchTdxSignals(S.bridgeUrl);
      if (!r || r.seq <= S.tdxSignalSeq) return 0;
      const fresh = r.signals.filter(s => (s.seq || 0) > S.tdxSignalSeq);
      S.tdxSignalSeq = r.seq;
      saveConfig();
      fresh.forEach(sig => {
        const typeMap = { rise: 'tdx_rise', near_limit: 'tdx_near_limit', seal_limit: 'tdx_seal_limit' };
        const type = typeMap[sig.type] || 'tdx_signal';
        const title = (sig.label || '通达信信号') + ' ' + (sig.name || sig.code);
        const tip = '通达信条件预警公式信号（' + (sig.time || '--:--:--') + '）· 来源 TDX桥接';
        emit('alert', { code: sig.code, name: sig.name || '', type, level: 'critical', title, tip, price: Number(sig.price) || 0, source: 'TDX' });
        logEvent('system', 'TDX信号 #' + sig.seq + ' ' + sig.label + ' ' + sig.code + ' ' + (sig.name || ''));
      });
      return fresh.length;
    } catch (e) { return 0; }
  }

  function setPollInterval(ms) {
    S.pollInterval = Number(ms) || CONFIG.poll.quoteMs;
    saveConfig();
    logEvent('system', '刷新周期调整为 ' + (S.pollInterval / 1000) + ' 秒');
    emit('update', snapshot());
  }
  /** v24：分时刷新周期（独立于行情轮询）。同步 API 分时缓存 TTL，并让 tick 立即按新频率调度 */
  function setMinuteInterval(ms) {
    const v = Number(ms);
    S.minuteInterval = [1000, 2000, 3000, 5000, 10000, 15000].indexOf(v) >= 0 ? v : CONFIG.poll.minuteMs;
    if (typeof API !== 'undefined' && API.setMinuteCacheTtl) API.setMinuteCacheTtl(S.minuteInterval);
    saveConfig();
    logEvent('system', '分时刷新周期调整为 ' + (S.minuteInterval / 1000) + ' 秒');
    // 重置分时加载时间戳，让下一轮 tick 立即拉一次新分时
    S.lastMinuteLoad = 0;
    emit('update', snapshot());
  }

  /* ---------- 预警历史持久化（重进APP不重置、不重复弹） ---------- */
  /** 本地交易日日期（北京时间 UTC+8）。不能用 toISOString()：
   *  toISOString 取 UTC 日期，每天 00:00–08:00 会算成"昨天"，导致跨日误判、
   *  去重表被清空 → 重进APP后已报警的股票又报一遍。 */
  function localDay() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function loadAlertHistory() {
    try {
      const raw = JSON.parse(localStorage.getItem(ALERT_CACHE_KEY) || 'null');
      if (!raw) return;
      const today = localDay();
      if (raw.date === today && Array.isArray(raw.alerts)) {
        S.alerts = raw.alerts;
        // 去重表键同时兼容两种存储：对象 或 [key,ts] 数组（防止旧版本数组化后失效）
        S.alertKeys = raw.alertKeys || {};
        if (Array.isArray(S.alertKeys)) {
          const obj = {}; S.alertKeys.forEach(p => { if (p && p[0]) obj[p[0]] = p[1]; });
          S.alertKeys = obj;
        }
        S.stats.alertsToday = raw.alerts.length;
        logEvent('system', '已恢复当日预警历史 ' + S.alerts.length + ' 条（信号时间保留，不重复弹报）');
      } else {
        // 跨日：清空但保留结构
        S.alerts = []; S.alertKeys = {}; S.stats.alertsToday = 0;
        S.riskLocked = {};   // v38：跨日释放风险快照锁定
      }
    } catch (e) {}
  }
  function saveAlertHistory() {
    try {
      localStorage.setItem(ALERT_CACHE_KEY, JSON.stringify({
        date: localDay(), alerts: S.alerts.slice(0, 200), alertKeys: S.alertKeys
      }));
    } catch (e) {}
  }
  function clearAlertHistory() {
    S.alerts = []; S.alertKeys = {}; S.stats.alertsToday = 0; S.boardAlerts = [];
    S.riskLocked = {};   // v38：清历史时同步释放风险快照
    saveAlertHistory();
    emit('update', snapshot());
  }
  function toggleRule(id) { S.rules[id] = !S.rules[id]; saveConfig(); logEvent('config', '条件切换：' + (CONFIG.rules.find(r => r.id === id) || {}).name + ' → ' + (S.rules[id] ? '开' : '关')); emit('update', snapshot()); }
  function setThreshold(k, v) { S.thresholds[k] = v; saveConfig(); logEvent('config', '阈值调整：' + k + ' = ' + v); emit('update', snapshot()); }
  /** 单条条件的 AND/OR 关系 */
  function ruleMode(id) { return S.ruleModes[id] === 'AND' ? 'AND' : 'OR'; }
  function setRuleMode(id, mode) {
    if (mode !== 'AND' && mode !== 'OR') return;
    if (!CONFIG.rules.some(r => r.id === id)) return;
    S.ruleModes[id] = mode;
    S.conditionMode = CONFIG.rules.every(r => S.ruleModes[r.id] === 'AND') ? 'AND' : 'OR';
    saveConfig();
    const nm = (CONFIG.rules.find(r => r.id === id) || {}).name || id;
    logEvent('config', '条件关系：' + nm + ' → ' + (mode === 'AND' ? 'AND（参与共振组）' : 'OR（独立预警）'));
    emit('update', snapshot());
  }
  /** 全局按钮：批量把所有条件设为同一关系 */
  function setAllRuleModes(mode) {
    if (mode !== 'OR' && mode !== 'AND') return;
    CONFIG.rules.forEach(r => { S.ruleModes[r.id] = mode; });
    S.conditionMode = mode;
    saveConfig();
    logEvent('config', '全部条件关系：' + (mode === 'AND' ? 'AND（全部共振）' : 'OR（各自独立预警）'));
    emit('update', snapshot());
  }
  function setConditionMode(mode) { setAllRuleModes(mode); }  // 兼容旧调用
  function setRiseSource(src) {
    if (['tx', 'min1', 'min2', 'min3'].indexOf(src) < 0) return;
    S.riseSource = src; saveConfig();
    const nm = { tx: '通达信分时涨速', min1: '1分钟涨速', min2: '2分钟涨速', min3: '3分钟涨速' };
    logEvent('config', '涨速口径：' + (nm[src] || src));
    emit('update', snapshot());
  }
  function ruleOn(id) { return S.rules[id] !== false; }

  /* ---------- 日志 ---------- */
  function logEvent(type, message, extra) {
    if (typeof LOG === 'undefined') return;
    LOG.add({ type: type === 'alert' ? 'alert' : 'system', message, extra });
  }

  /* ---------- 指标计算 ---------- */
  function calcIndicators(code, quote, bars) {
    if (!bars || bars.length < 20 || !quote || quote.price <= 0) return null;
    const n = Math.min(60, bars.length);
    const recent = bars.slice(-n);
    let hi = -Infinity, lo = Infinity;
    for (let i = 0; i < recent.length; i++) {
      if (recent[i].high > hi) hi = recent[i].high;
      if (recent[i].low < lo) lo = recent[i].low;
    }
    let sum = 0;
    const closes = bars.slice(-20);
    for (let i = 0; i < closes.length; i++) sum += closes[i].close;
    const ma20 = sum / 20;
    const pos60 = hi > lo ? (quote.price - lo) / (hi - lo) * 100 : 50;
    const bias = ma20 > 0 ? (quote.price - ma20) / ma20 * 100 : 0;
    return {
      pos60: round(pos60, 1), ma20: round(ma20, 3), bias: round(bias, 2),
      high60: round(hi, 3), low60: round(lo, 3)
    };
  }

  /** v41：早盘半小时判定（09:30-10:00）。与 api.js 同源，供调度/候选/快评/冷却共用 */
  function isEarlySession(ts) {
    if (typeof API !== 'undefined' && typeof API.isEarlySession === 'function') return API.isEarlySession(ts);
    const d = ts ? new Date(ts) : new Date();
    const hm = d.getHours() * 100 + d.getMinutes();
    return hm >= 930 && hm <= 1000;
  }

  /** v41：支持2~5根短分时（开盘前5分钟不再因不足6根bar而完全失明）；6根以上保持原口径 */
  function calcRise(points) {
    if (!points || points.length < 2) return null;
    const n = points.length;
    const p = points.map(x => x.price);
    const vols = points.map(x => x.cumVol || 0);
    const last = p[n - 1];
    const pct = (base) => base > 0 ? (last - base) / base * 100 : 0;
    const at = (k) => p[Math.max(0, n - 1 - k)];
    const r1 = pct(at(1));
    const r2 = n >= 3 ? pct(at(2)) : r1;   // 2分钟涨速
    const r3 = n >= 4 ? pct(at(3)) : r2;
    const r5 = n >= 6 ? pct(at(5)) : r3;
    const volLast = Math.max(0, vols[n - 1] - (n >= 2 ? vols[n - 2] : 0));
    const baseIdx = Math.max(0, n - 6);
    const span = n - 1 - baseIdx;
    const volAvg = span > 0 ? (vols[n - 1] - vols[baseIdx]) / span : volLast;
    const volBoost = n < 3 ? 1.0 : round(volLast / Math.max(1, volAvg), 2);
    return { r1: round(r1, 2), r2: round(r2, 2), r3: round(r3, 2), r5: round(r5, 2), volBoost, last };
  }

  /** 按所选口径取涨速值与阈值，返回 {val, thr, label}；tx 口径取行情瞬时涨速(腾讯自算60秒滑窗/东财f22兜底) */
  function riseBySource(rise, quote, t) {
    const src = S.riseSource;
    if (src === 'tx') {
      const v = quote && isFinite(quote.speed) ? quote.speed : 0;
      return { val: round(v, 2), thr: num2(t.riseTx), label: '分时涨速' };
    }
    if (!rise) return { val: 0, thr: 0, label: '分钟涨速' };
    if (src === 'min1') return { val: rise.r1, thr: num2(t.rise1), label: '1分钟' };
    if (src === 'min2') return { val: rise.r2, thr: num2(t.rise2), label: '2分钟' };
    return { val: rise.r3, thr: num2(t.rise3), label: '3分钟' };
  }
  function num2(v) { const n = parseFloat(v); return isFinite(n) ? n : 0; }

  function limitPrice(code, prevClose, name) {
    if (!prevClose) return 0;
    let rate = /^30/.test(code) || /^688/.test(code) ? 0.20 : 0.10;
    if (/ST/i.test(name || '')) rate = 0.05;
    return Math.round(prevClose * (1 + rate) * 100) / 100;
  }

  /* ---------- 数据加载 ---------- */
  async function loadQuotes() {
    const pool = activePool();
    const secids = pool.map(s => s.secid).concat(['1.000001']);
    // 补拉首板卖出监控的待卖股（昨日首板前两只可能不在当前股池）
    if (typeof SellMonitor !== 'undefined' && SellMonitor.enabled()) {
      (SellMonitor.watchList() || []).forEach(it => {
        const sid = it.secid || ((/^(6|9)/.test(it.code) ? '1.' : '0.') + it.code);
        if (secids.indexOf(sid) < 0) secids.push(sid);
      });
    }
    let q;
    try {
      q = await API.fetchQuotes(secids);
    } catch (e) {
      // v39：行情偶发全源失败时保留上次快照，绝不打断 tick——
      // 否则 quickEval/全量评估一并跳过，出现「盘中完全无预警」的静默故障。
      S.stats.quoteFails = (S.stats.quoteFails || 0) + 1;
      logEvent('system', '行情拉取失败，沿用上次快照：' + (e && e.message || e));
      return false;
    }
    const idx = q['000001'];
    S.quotes = q;
    if (idx) {
      S.index.price = idx.price; S.index.chg = idx.chg;
      S.index.above = S.index.ma20 > 0 ? idx.price > S.index.ma20 : false;
      S.index.up = idx.chg > S.thresholds.marketUp;
      S.index.ok = (!ruleOn('market_above_ma20') || S.index.above) && (!ruleOn('market_up_05') || S.index.up);
    }
    // 四大指数（低频随行情刷新）
    API.fetchMajorIndices().then(list => { if (list && list.length) { S.majorIndices = list; } }).catch(() => {});
    emit('status', { type: 'index', data: S.index });
  }

  async function loadIndexMA() {
    try {
      const bars = await API.fetchIndexDaily(30);
      if (bars.length >= 20) {
        S.index.ma20 = round(bars.slice(-20).reduce((a, b) => a + b.close, 0) / 20, 2);
        S.index.above = S.index.price > 0 ? S.index.price > S.index.ma20 : false;
        S.index.ok = (!ruleOn('market_above_ma20') || S.index.above) && (!ruleOn('market_up_05') || S.index.up);
        emit('status', { type: 'index', data: S.index });
        emit('update', snapshot());   // 关键：MA加载完立即刷新UI，不再等下一轮
        logEvent('system', '指数20日均线已加载：' + S.index.ma20);
      }
    } catch (e) {
      logEvent('system', '指数均线加载失败：' + (e.message || e));
    }
  }

  /** 读取本地持久化的指标缓存（按交易日）；命中则秒开 */
  function loadIndicatorCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(DAILY_CACHE_KEY) || 'null');
      if (!raw || !raw.date) return false;
      const today = new Date().toISOString().slice(0, 10);
      // 缓存超过3天视为过期
      if ((Date.now() - raw.ts) > 3 * 86400 * 1000) return false;
      let n = 0;
      for (const code in raw.data) {
        if (raw.data[code] && raw.data[code].ma20) { S.indicators[code] = raw.data[code]; n++; }
      }
      if (n) { logEvent('system', '已加载本地指标缓存 ' + n + ' 只（' + raw.date + '），秒开就绪'); }
      return n > 0;
    } catch (e) { return false; }
  }

  function saveIndicatorCache() {
    try {
      const data = {};
      const today = new Date().toISOString().slice(0, 10);
      for (const code in S.indicators) {
        const x = S.indicators[code];
        data[code] = { pos60: x.pos60, ma20: x.ma20, bias: x.bias, high60: x.high60, low60: x.low60 };
      }
      localStorage.setItem(DAILY_CACHE_KEY, JSON.stringify({ date: today, ts: Date.now(), data }));
    } catch (e) {}
  }

  /** 拉取125只日K线并计算指标（后台渐进，不阻塞首屏） */
  async function loadDailyAll(progressCb, force) {
    const pool = activePool();
    const barsList = await API.mapLimit(pool, 10, async s => {
      return await API.fetchDaily(s.code, s.mkt, 65);
    }, progressCb);
    let needSave = false, okN = 0, failN = 0;
    pool.forEach((s, i) => {
      if (barsList[i] && barsList[i].length) {
        S.daily[s.code] = barsList[i];
        const ind = calcIndicators(s.code, S.quotes[s.code] || { price: barsList[i][barsList[i].length - 1].close }, barsList[i]);
        if (ind) { S.indicators[s.code] = ind; needSave = true; okN++; }
        else failN++;
      } else failN++;
    });
    if (needSave) saveIndicatorCache();
    S.lastDailyLoad = Date.now();
    logEvent('system', '日K线指标已更新 ' + okN + ' 只' + (failN ? '（' + failN + ' 只失败，分位显示 --）' : ''));
    // v22-fix：算出分位后必须主动刷新 UI，否则股池列表一直显示 --（等下一次tick太慢/限流时更久）
    emit('update', snapshot());
    return okN;
  }

  async function loadMinuteFor(candidates) {
    // v22/v40/v41：分时加载优先级 = 涨速异动股(腾讯/新浪自算、东财f22)优先 + 涨幅榜前20。
    // 早盘异动密集，上限由24放宽到40，避免脉冲股被截断；非早盘维持24。
    const early = isEarlySession();
    const speedGate = early
      ? Math.max(0.25, (num2(S.thresholds.earlyRiseTx) || 0.5) * 0.6)
      : Math.max(0.3, num2(S.thresholds.riseTx) || 0.5);
    const speedFirst = candidates.filter(s => {
      const q = S.quotes[s.code];
      return q && isFinite(q.speed) && q.speed >= speedGate;
    });
    const byChg = candidates.slice(0, early ? 26 : 20);
    const seen = {}; const list = [];
    speedFirst.concat(byChg).forEach(s => { if (!seen[s.code]) { seen[s.code] = 1; list.push(s); } });
    const cap = early ? 40 : 24;
    const arr = await API.mapLimit(list.slice(0, cap), early ? 8 : 6, async s => await API.fetchMinute(s.code, s.mkt));
    list.slice(0, cap).forEach((s, i) => { if (arr[i] && arr[i].length) S.minute[s.code] = arr[i]; });
  }

  /** 加载开盘啦「上次涨停原因 → 最关联板块」映射（低频，缓存6小时）
   *  结果写 S.reasonMap[code] = {date,theme,reason,tags,boardName,boardCode,...} */
  async function loadReasons() {
    try {
      const map = await API.fetchKplReasons(5);
      if (map && Object.keys(map).length) {
        S.reasonMap = map;
        if (S.lastReasonCount !== Object.keys(map).length) {
          S.lastReasonCount = Object.keys(map).length;
          logEvent('system', '已载入开盘啦涨停原因映射 ' + S.lastReasonCount + ' 只（近5交易日）');
        }
      }
    } catch (e) {}
  }

  /** 取个股「最关联板块」：优先用上次涨停原因的题材板块名，匹配东财板块码；
   *  未命中则回退到当前主力净流入最高的所属板块。返回 {code,name,src,reason} */
  function pickBoardFor(s) {
    const r = S.reasonMap[s.code];
    if (r && r.boardName) {
      const hit = matchBoardByName(r.boardName, r.theme);
      if (hit) return { code: hit.code, name: hit.name, src: 'reason', reason: r };
      // 开盘啦自带板块码（若与东财一致可直接用）
      if (r.boardCode && /^BK\d+$/.test(r.boardCode))
        return { code: r.boardCode, name: r.boardName, src: 'reason', reason: r };
    }
    const bs = S.boards[s.code] || [];
    if (bs.length) return { code: bs[0].code, name: bs[0].name, src: 'flow', reason: r || null };
    return null;
  }

  /** 题材名 → 东财板块代码：在行业+概念板块列表里做包含/被包含匹配 */
  function matchBoardByName(boardName, theme) {
    const pool = [].concat(S.boardWatch.industry || [], S.boardWatch.concept || []);
    const cands = [boardName, theme].filter(Boolean).map(x => String(x).split('+')[0].trim());
    for (const c of cands) {
      if (!c) continue;
      let best = null;
      for (const b of pool) {
        if (!b.name) continue;
        if (b.name === c) { best = b; break; }
        if (b.name.indexOf(c) >= 0 || c.indexOf(b.name) >= 0) { if (!best) best = b; }
      }
      if (best) return best;
    }
    return null;
  }

  /** 板块联动数据：候选股的所属板块 + 最强板块行情 + 板块内核心股
   *  低频刷新（每60秒），板块归属缓存6小时。板块选择以「上次涨停原因关联板块」优先。 */
  async function loadBoardsFor(candidates) {
    if (!ruleOn('board_sync') && !ruleOn('board_core_sync')) return;
    const list = candidates.slice(0, 12);
    // 1) 拉涨停原因映射（低频，内部缓存6h）+ 候选股所属板块（缓存6h）
    await loadReasons();
    await API.mapLimit(list, 5, async s => {
      if (!S.boards[s.code]) {
        try { S.boards[s.code] = await API.fetchStockBoards(s.code, s.mkt); } catch (e) {}
      }
    });
    // 2) 取每只候选股的最关联板块（涨停原因题材优先），拉其行情+核心股
    const boardCodes = new Set();
    list.forEach(s => {
      const pick = pickBoardFor(s);
      if (pick && pick.code) { boardCodes.add(pick.code); S.pickedBoard = S.pickedBoard || {}; S.pickedBoard[s.code] = pick; }
    });
    await API.mapLimit([...boardCodes], 5, async bcode => {
      try {
        const q = await API.fetchBoardQuote(bcode);
        const top = await API.fetchBoardTopStocks(bcode, 8);
        if (q) S.boardQuotes[bcode] = Object.assign(q, { top: top || [] });
      } catch (e) {}
    });
  }

  /** 首板卖出监控：为待卖股补拉板块联动数据（低频，独立于候选股）
   *  结果写入 S.sellBoardLian[code] = {lian:bool, board:string, coreUp:number}
   *  用于「高开≥6%博弈连板」三条件门控中的板块联动判定 */
  async function loadBoardsForSellWatch() {
    if (typeof SellMonitor === 'undefined' || !SellMonitor.enabled()) return;
    const watch = SellMonitor.watchList() || [];
    if (!watch.length) return;
    await loadReasons();
    await API.mapLimit(watch, 4, async it => {
      const mkt = /^(6|9)/.test(it.code) ? '1' : '0';
      try {
        if (!S.boards[it.code]) S.boards[it.code] = await API.fetchStockBoards(it.code, mkt);
        // 与实时监控一致：涨停原因题材板块优先
        const pick = pickBoardFor({ code: it.code, mkt });
        if (!pick || !pick.code) { S.sellBoardLian[it.code] = { lian: false, board: '', coreUp: 0 }; return; }
        const bcode = pick.code;
        let bq = S.boardQuotes[bcode];
        if (!bq) {
          const q = await API.fetchBoardQuote(bcode);
          const top = await API.fetchBoardTopStocks(bcode, 8);
          if (q) bq = Object.assign(q, { top: top || [] });
        }
        const coreUp = bq ? (bq.top || []).filter(x =>
          x.chg >= S.thresholds.boardChgMin && x.volRatio >= S.thresholds.boardVolRatio).length : 0;
        S.sellBoardLian[it.code] = {
          lian: coreUp >= 2, board: (bq && bq.name) || pick.name || '', coreUp: coreUp,
          reason: pick.reason || null
        };
      } catch (e) {
        S.sellBoardLian[it.code] = { lian: false, board: '', coreUp: 0 };
      }
    });
  }

  /** 判定个股的板块联动信号 */
  function evalBoard(s) {
    const pick = (S.pickedBoard && S.pickedBoard[s.code]) || pickBoardFor(s);
    if (!pick || !pick.code) return null;
    const bcode = pick.code;
    const bq = S.boardQuotes[bcode];
    if (!bq) return null;
    const hits = [];
    const bSyncOK = bq.chg >= S.thresholds.boardChgMin && bq.mainNet > 0;
    const coreUp = (bq.top || []).filter(x =>
      x.chg >= S.thresholds.boardChgMin && x.volRatio >= S.thresholds.boardVolRatio).length;
    const bCoreOK = coreUp >= S.thresholds.boardCoreMin;
    // v30：联动核心个股（当日真正同步放量上涨的成分股），注入板块联动类预警
    const linked = S.thresholds.boardLinkedCore !== 0
      ? buildLinkedCores(bq.top, S.thresholds, S.thresholds.boardLinkedCoreN || 5)
      : { list: [], text: '' };
    const linkedCores = linked.list;
    // 涨停原因备注（题材来源时标注）
    const reasonTag = pick.src === 'reason' && pick.reason
      ? '【上次涨停·' + (pick.reason.theme || pick.reason.boardName) + '】' : '';
    const syncHit = {
      id: 'board_sync', level: 'warning',
      label: reasonTag + '板块共振·' + bq.name + ' ' + round(bq.chg, 1) + '%',
      meta: { board: bq.name, boardChg: bq.chg, mainNet: bq.mainNet, reason: pick.reason || null, boardSrc: pick.src, linkedCores }
    };
    const coreHit = {
      id: 'board_core_sync', level: 'warning',
      label: reasonTag + '核心股同步拉升 ' + coreUp + '只·' + bq.name,
      meta: { board: bq.name, coreUp, top: (bq.top || []).slice(0, 5), reason: pick.reason || null, boardSrc: pick.src, linkedCores }
    };
    const andIds = [], orIds = [];
    if (ruleOn('board_sync')) (ruleMode('board_sync') === 'AND' ? andIds : orIds).push('board_sync');
    if (ruleOn('board_core_sync')) (ruleMode('board_core_sync') === 'AND' ? andIds : orIds).push('board_core_sync');
    if (orIds.indexOf('board_sync') >= 0 && bSyncOK) hits.push(syncHit);
    if (orIds.indexOf('board_core_sync') >= 0 && bCoreOK) hits.push(coreHit);
    // AND 组：两条都参与时需同时命中才报一条板块共振；只有一条参与则等同独立预警
    if (andIds.length && andIds.every(k => k === 'board_sync' ? bSyncOK : bCoreOK)) {
      if (andIds.length === 1) hits.push(andIds[0] === 'board_sync' ? syncHit : coreHit);
      else hits.push({
        id: 'combo_board_and', level: 'warning',
        label: reasonTag + '板块AND共振·' + bq.name + '（板块拉升＋核心股同步）',
        meta: { board: bq.name, boardChg: bq.chg, coreUp, reason: pick.reason || null, boardSrc: pick.src, linkedCores }
      });
    }
    return hits.length ? hits : null;
  }

  /** v27：从日线估算当日连板数（连续涨停天数，今日算起） */
  function streakUp(code) {
    const bars = S.daily[code];
    if (!bars || bars.length < 2) return 1;
    const s = activePool().find(x => x.code === code) || { code };
    const lr = /^(300|301|688|689)/.test(code) ? 0.20 : (s.name && s.name.indexOf('ST') >= 0 ? 0.05 : 0.10);
    let streak = 1;
    for (let i = bars.length - 1; i >= 1; i--) {
      const prev = bars[i - 1], cur = bars[i];
      const pc = num2(prev.close);
      if (!(pc > 0)) break;
      const zt = Math.round(pc * (1 + lr) * 100) / 100;
      if (num2(cur.high) >= zt * 0.995) streak++; else break;
    }
    return streak;
  }

  /* ---------- v25：秒板炸板风险评分 ----------
   * 参考德生科技12/15：高开5.4%→09:35秒板→09:40涨停价放量78030手后炸板→收+1.23%。
   * 四个可实时判断的风险因子，触板那一刻就能算等级，事前提示炸板风险：
   *   ① 高开幅度：高开越多，越可能是"高开诱多+涨停出货"
   *   ② 触板速度：开盘N分钟内即封=秒板，换手不充分、抛压未释放
   *   ③ 分时涨幅结构：若高开已透支(开盘涨幅接近涨停)，秒板后回落空间大
   *   ④ 60日分位：高位股秒板追涨盘多，炸板概率高
   * 返回 {score, level, label, factors[]}；level: high/medium/low
   */
  function sealRisk(s, q, ind) {
    const t = S.thresholds;
    const factors = [];
    let score = 0;
    // ① 高开幅度
    const openChg = q.prevClose > 0 ? (q.open - q.prevClose) / q.prevClose * 100 : 0;
    if (openChg >= t.sealHighOpen) { score += 35; factors.push('高开' + round(openChg, 1) + '%透支'); }
    else if (openChg >= 2) { score += 15; factors.push('高开' + round(openChg, 1) + '%'); }
    // ② 触板速度：用分时首根涨停时刻判断（无分时则用当前分钟兜底）
    let sealMin = null;
    const pts = S.minute[s.code] || [];
    const lp = limitPrice(s.code, q.prevClose, q.name || s.name);
    for (let i = 0; i < pts.length; i++) {
      if (lp > 0 && pts[i].price >= lp - 0.001) { sealMin = minuteOf(pts[i].time); break; }
    }
    if (sealMin == null) {
      const d = new Date(); sealMin = d.getHours() * 60 + d.getMinutes();
    }
    const minsFromOpen = sealMin - (9 * 60 + 30);
    if (minsFromOpen <= t.sealFastMin) { score += 30; factors.push('开盘' + minsFromOpen + '分钟秒板'); }
    else if (minsFromOpen <= 30) { score += 12; factors.push('早盘' + minsFromOpen + '分钟封板'); }
    // ③ 开盘涨幅已接近涨停（高开透支型）
    if (q.prevClose > 0 && lp > 0) {
      const openToLimit = (lp - q.open) / q.prevClose * 100; // 开盘到涨停还差多少(按前收%)
      if (openToLimit <= 3) { score += 15; factors.push('开盘距涨停仅' + round(openToLimit, 1) + '%'); }
    }
    // ④ 60日分位高位
    if (ind && ind.pos60 != null && ind.pos60 >= t.sealPosHigh) { score += 20; factors.push('60日分位' + round(ind.pos60, 0) + '%高位'); }
    else if (ind && ind.pos60 != null && ind.pos60 >= 50) { score += 8; }

    // v27 新增因子（研究结论：连板身位/高乖离秒板炸板回落最深）
    if (t.sealRiskFutureB !== 0) {
      const lian = streakUp(s.code);       // 当日连板数
      if (lian >= 2) { score += 15; factors.push('连板' + lian + '板高位'); }
      if (ind && Math.abs(ind.bias) >= 15) { score += 20; factors.push('乖离' + round(ind.bias, 0) + '%透支'); }
    }

    const hiEdge = num2(t.sealRiskHigh) || 60, midEdge = num2(t.sealRiskMedium) || 35;
    const level = score >= hiEdge ? 'high' : (score >= midEdge ? 'medium' : 'low');
    const label = level === 'high' ? '高风险·秒板炸板' : (level === 'medium' ? '中风险·盯封单' : '低风险·封板健康');
    return { score, level, label, factors, openChg: round(openChg, 1), sealMin, minsFromOpen };
  }
  function minuteOf(hhmm) {
    const s = String(hhmm || '').replace(':', '');
    const h = parseInt(s.slice(0, 2), 10) || 0;
    const m = parseInt(s.slice(2, 4), 10) || 0;
    return h * 60 + m;
  }

  /* ---------- v32：分时+日线双维度炸板风险打分（近一月116例触板样本） ----------
   * 来自研究报告：基准50分，触板瞬间可知因子加减分，0-100越高越危险。
   * 分层(秒板子集)：0-39低(炸板8.3%) / 40-59中(6.7%) / 60-79高(41.7%) / 80+极高(75%)
   * 与 v25 旧模型并存：sealRiskV2=1 时主链路用本模型，旧分存 risk.legacyScore 供对照。
   */
  function boardZtInfo(code) {
    // 板块涨停家数+均涨幅；板块数据未加载时 known=false，避免误判"板块无涨停共振"
    const pick = (S.pickedBoard && S.pickedBoard[code]) || pickBoardFor({ code });
    if (!pick || !pick.code) return { known: false, n: 0, chg: 0, name: '' };
    const bq = S.boardQuotes[pick.code];
    if (!bq) return { known: false, n: 0, chg: 0, name: pick.name || '' };
    const top = bq.top || [];
    let n = top.filter(x => x && x.chg >= 9.5).length;
    // 开盘啦题材榜涨停家数更全（若题材名匹配）
    const kpl = ((S.boardWatch && S.boardWatch.kpl) || []).find(b =>
      b.name && pick.name && (b.name === pick.name || b.name.indexOf(pick.name) >= 0 || pick.name.indexOf(b.name) >= 0));
    if (kpl && kpl.count > n) n = kpl.count;
    return { known: true, n, chg: num2(bq.chg), name: bq.name || pick.name || '' };
  }

  function sealRiskV2(s, q, ind) {
    const t = S.thresholds;
    const det = [];
    const add = (name, pts, why) => { if (pts) det.push({ name, pts, why }); };
    const factors = [];
    // 1) 板块联动（最强因子）：板块数据未加载则跳过，避免误判
    const bz = boardZtInfo(s.code);
    if (bz.known) {
      if (bz.n === 0) { add('板块无涨停共振', 25, '板块池内涨停0家'); factors.push('板块无涨停共振'); }
      else if (bz.n === 1) { add('板块共振弱', 12, '板块仅1家涨停'); factors.push('板块共振弱'); }
      else if (bz.n >= 3) { add('板块强共振', -12, '板块' + bz.n + '家涨停'); factors.push('板块强共振'); }
      if (bz.chg < 0) { add('板块整体飘绿', 10, '板块均涨' + bz.chg + '%'); factors.push('板块飘绿'); }
      else if (bz.chg >= 3) { add('板块整体强势', -8, '板块均涨' + bz.chg + '%'); factors.push('板块强势'); }
    }
    // 2) 大盘环境
    if (!S.index.above) { add('大盘破20日线', 12, '大盘失守20日线'); factors.push('大盘破20线'); }
    const mchg = num2(S.index.chg);
    if (mchg < -1) { add('大盘明显下跌', 8, '大盘' + mchg + '%'); factors.push('大盘下跌'); }
    else if (mchg >= 1.5) { add('大盘走强', -6, '大盘+' + mchg + '%'); factors.push('大盘走强'); }
    // 3) 位置（日线）
    const pos = ind && ind.pos60 != null ? ind.pos60 : 50;
    if (pos >= 85) { add('60日分位极高', 18, '分位' + round(pos, 0) + '%'); factors.push('分位' + round(pos, 0) + '%极高'); }
    else if (pos >= 70) { add('60日分位偏高', 10, '分位' + round(pos, 0) + '%'); factors.push('分位偏高'); }
    else if (pos <= 30) { add('低位安全', -8, '分位' + round(pos, 0) + '%'); factors.push('低位'); }
    const bias = ind && ind.bias != null ? ind.bias : 0;
    if (bias >= 15) { add('20日乖离过大', 15, '乖离+' + round(bias, 0) + '%'); factors.push('乖离过大'); }
    else if (bias >= 10) { add('20日乖离偏高', 8, '乖离+' + round(bias, 0) + '%'); factors.push('乖离偏高'); }
    else if (bias <= -5) { add('乖离为负/贴近均线', -6, '乖离' + round(bias, 0) + '%'); factors.push('乖离为负'); }
    // 4) 连板高度
    const lian = streakUp(s.code);
    if (lian >= 3) { add('高位连板', 12, lian + '连板'); factors.push(lian + '连板'); }
    else if (lian === 2) { add('二板接力', 6, '2连板'); factors.push('2板接力'); }
    // 5) 高开幅度
    const openChg = q.prevClose > 0 ? (q.open - q.prevClose) / q.prevClose * 100 : 0;
    if (openChg >= 7) { add('大幅高开', 12, '高开+' + round(openChg, 1) + '%'); factors.push('大幅高开' + round(openChg, 1) + '%'); }
    else if (openChg >= 5) { add('较高高开', 7, '高开+' + round(openChg, 1) + '%'); factors.push('高开' + round(openChg, 1) + '%'); }
    else if (openChg < 0) { add('低开更稳', -5, '低开' + round(openChg, 1) + '%'); factors.push('低开'); }
    // 6) 资金代理：量比过大=分歧
    const vr = num2(q.volRatio) || 1;
    if (vr >= 4) { add('放量过猛(分歧)', 10, '量比' + vr); factors.push('放量过猛'); }
    else if (vr >= 3) { add('放量偏大', 5, '量比' + vr); factors.push('放量偏大'); }
    // 7) 早盘资金集中度：触板瞬间不可得全天数据，仅过10:00且有分时累计额时作代理，否则跳过
    let early = null;
    const pts = S.minute[s.code] || [];
    const nowDate = new Date();
    const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
    if (nowMin >= 600 && pts.length) {
      let amt10 = 0, amtLast = 0;
      pts.forEach(p => {
        const m = minuteOf(p.time);
        if (m <= 600) amt10 = num2(p.cumAmt);
        amtLast = num2(p.cumAmt);
      });
      if (amtLast > 0) early = amt10 / amtLast * 100;
    }
    if (early != null) {
      if (early >= 70) { add('早盘资金高度集中', -8, '早盘占比' + round(early, 0) + '%'); factors.push('早盘抢筹'); }
      else if (early < 40) { add('早盘资金分散', 8, '早盘占比' + round(early, 0) + '%'); factors.push('早盘分散'); }
    }
    // 触板时刻（沿用旧模型口径，供文案展示）
    let sealMin = null;
    const lp = limitPrice(s.code, q.prevClose, q.name || s.name);
    for (let i = 0; i < pts.length; i++) {
      if (lp > 0 && pts[i].price >= lp - 0.001) { sealMin = minuteOf(pts[i].time); break; }
    }
    if (sealMin == null) sealMin = nowMin;
    // 总分：基准50，clamp 0-100
    let score = 50;
    det.forEach(x => { score += x.pts; });
    score = Math.max(0, Math.min(100, score));
    const hi = num2(t.sealRiskHigh) || 60, ex = num2(t.sealRiskExtreme) || 80, mid = num2(t.sealRiskMedium) || 35;
    let level, label, bucket, breakRate, advice;
    if (score >= ex) {
      level = 'extreme'; bucket = '极高(80+)'; breakRate = 75;
      label = '极高风险·炸板高发'; advice = '禁止追板，已有持仓封单转弱立即撤离';
    } else if (score >= hi) {
      level = 'high'; bucket = '高(60-79)'; breakRate = 41.7;
      label = '高风险·谨慎打板'; advice = '不买或减半，板块涨停家数是第一否决项';
    } else if (score >= mid) {
      level = 'medium'; bucket = '中(40-59)'; breakRate = 6.7;
      label = '中风险·盯封单'; advice = '盯紧封单与开板次数，封单骤减即走';
    } else {
      level = 'low'; bucket = '低(0-39)'; breakRate = 8.3;
      label = '低风险·封板健康'; advice = '结构健康，可按系统条件参与';
    }
    return { score, level, label, factors, detail: det, model: 'v32', bucket, breakRate, advice,
      openChg: round(openChg, 1), minsFromOpen: sealMin - (9 * 60 + 30),
      board: bz.name, boardZt: bz.n, boardZtKnown: bz.known,
      earlyAmt: early == null ? null : round(early, 0) };
  }

  /* v32：盘中过程信号（触板后）——开板次数/守板占比，给出撤离提醒 */
  function sealProcessSignal(code) {
    const q = S.quotes[code];
    const s = activePool().find(x => x.code === code);
    if (!q || !s) return null;
    const lp = limitPrice(code, q.prevClose, q.name || s.name);
    if (!(lp > 0)) return null;
    const pts = (S.minute[code] || []).filter(p => p && p.price > 0);
    if (pts.length < 2) return null;
    let fi = -1;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].price >= lp - 0.001) { fi = i; break; }
    }
    if (fi < 0) return null;
    const tail = pts.slice(fi);
    let breaks = 0, wasOpen = false, hold = 0;
    tail.forEach(p => {
      if (p.price >= lp - 0.01) { hold++; wasOpen = false; }
      else if (!wasOpen && p.price < lp * 0.995) { breaks++; wasOpen = true; }
    });
    const holdRatio = hold / tail.length;
    let signal = '';
    if (breaks >= 2) signal = '开板' + breaks + '次·高度警戒';
    else if (breaks >= 1) signal = '已开板·警戒';
    if (holdRatio < 0.5) signal += (signal ? '、' : '') + '守板占比' + round(holdRatio * 100, 0) + '%<50%·撤离';
    return signal ? { breaks, holdRatio: round(holdRatio * 100, 0), signal } : null;
  }

  /* v33/v38：风控页 —— 全池风险打分
   * v38修复：已触板股使用「首次触板锁定快照」，分数当日不再随盘中量比/板块/累计额漂移；
   *          未触板股仍为实时预打分（标注 provisional），开板股沿用当日锁定分。 */
  function riskBoard() {
    const pool = activePool();
    const rows = [];
    pool.forEach(s => {
      const q = S.quotes[s.code];
      if (!q || q.price <= 0) return;
      const ind = S.indicators[s.code];
      const lp = limitPrice(s.code, q.prevClose, q.name || s.name);
      const sealed = lp > 0 && q.price >= lp - 0.001;
      // 当日触板过（含开板）→ 用锁定快照；否则实时预打分
      const locked = !!S.riskLocked[s.code];
      const r = locked ? S.riskLocked[s.code] : sealRiskV2(s, q, ind);
      const proc = sealed ? sealProcessSignal(s.code) : null;
      rows.push({
        code: s.code, name: s.name || q.name || s.code,
        price: q.price, chg: q.chg, sealed: sealed,
        score: r.score, level: r.level, label: r.label, bucket: r.bucket,
        breakRate: r.breakRate, advice: r.advice, factors: r.factors,
        detail: r.detail, board: r.board, boardZt: r.boardZt, boardZtKnown: r.boardZtKnown,
        openChg: r.openChg, pos60: ind ? ind.pos60 : null, bias: ind ? ind.bias : null,
        process: proc,
        locked: locked, lockedAt: r.lockedAt || '',   // v38：触板定格时间，供UI标注
        provisional: !locked                          // v38：未触板=实时预估
      });
    });
    rows.sort((a, b) => (b.sealed - a.sealed) || (b.score - a.score));
    return rows;
  }

  /* ---------- 条件判定（支持 OR 独立 / AND 共振）---------- */
  function evalStock(s) {
    const q = S.quotes[s.code];
    if (!q || q.price <= 0) return null;
    const ind = S.indicators[s.code];
    const t = S.thresholds;
    const hits = [];
    // 条件状态：ok=是否命中, on=是否启用, label=命中文案, level=预警级别
    const cond = {};
    const lowOK = ind && ind.pos60 < t.lowPos;
    cond.low_position = { ok: !!lowOK, on: ruleOn('low_position'), label: '低位' + (ind ? ind.pos60 : '') + '%', level: 'info' };
    const biasOK = ind && Math.abs(ind.bias) < t.biasMax;
    cond.bias_under_5 = { ok: !!biasOK, on: ruleOn('bias_under_5'), label: '乖离' + (ind ? ind.bias : '') + '%', level: 'info' };
    const volOK = q.volRatio >= t.volMin && q.volRatio <= t.volMax;
    cond.volume_mild = { ok: !!volOK, on: ruleOn('volume_mild'), label: '量比' + q.volRatio, level: 'info' };
    // 大盘前置
    cond.market_above_ma20 = { ok: !!S.index.above, on: ruleOn('market_above_ma20'), label: '大盘站上20日线', level: 'info' };
    cond.market_up_05 = { ok: !!S.index.up, on: ruleOn('market_up_05'), label: '大盘涨>' + t.marketUp + '%', level: 'info' };

    const rise = calcRise(S.minute[s.code]);
    const rs = riseBySource(rise, q, t); // 按所选口径取涨速
    // 快速拉升：主口径达标即可；tx口径无分钟数据时也可判定
    let fastOK = rs.val >= rs.thr && (rs.thr === t.riseTx ? true : rise && rise.volBoost >= 1.2);
    // v42：非早盘强脉冲(≥1.5%)放宽量能门槛至0.8，避免缩量急拉漏报（温和1%波动仍受1.2倍过滤）
    if (!isEarlySession() && rise && rise.r1 >= Math.max(1.5, num2(t.rise1)) && rise.volBoost >= 0.8) fastOK = true;
    // v41 早盘快通道：09:30-10:00 不等6根分钟K/5分钟量能基准，
    // 腾讯/新浪自算即时涨速(8~20秒短窗+今开基线)或短分时1分钟涨幅达标即刻触发
    if (isEarlySession()) {
      const earlySpeedThr = Math.max(0.3, num2(t.earlyRiseTx) || 0.5);
      const earlyRiseThr = num2(t.earlyRise1) || 0.8;
      if (isFinite(q.speed) && q.speed >= earlySpeedThr) fastOK = true;
      // v42：早盘1分钟强脉冲不再被量能门槛吞掉（ST股/缩量高控盘股同样要报）
      if (rise && rise.r1 >= earlyRiseThr &&
          (rise.r1 >= Math.max(1.0, earlyRiseThr) || rise.volBoost >= 0.5)) fastOK = true;
    }
    cond.fast_rise = { ok: !!fastOK, on: ruleOn('fast_rise'), label: rs.label + '拉升+' + rs.val + '%', level: 'warning', meta: rise, tip: '快速拉升(' + rs.label + ')，关注是否封板；未封板不追高' };

    const lp = limitPrice(s.code, q.prevClose, q.name || s.name);
    const wasArmed = S.sealArmed[s.code] !== false;   // v42：开板后重新武装，回封算新触板
    const gapPct = lp > 0 ? (lp - q.price) / lp * 100 : 99;
    const sealedOK = lp > 0 && q.price >= lp - 0.001;
    const nearOK = lp > 0 && !sealedOK && gapPct <= t.nearLimit && q.chg > 0;
    // v25：触板即算秒板炸板风险等级，注入预警文案与日志
    const risk = sealedOK ? sealRisk(s, q, ind) : null;
    // v32：分时+日线双维度模型覆盖旧分（默认开），旧分保留在 legacyScore 供对照
    if (sealedOK && risk && t.sealRiskV2 !== 0) {
      const v2 = sealRiskV2(s, q, ind);
      risk.legacyScore = risk.score;
      risk.score = v2.score; risk.level = v2.level; risk.label = v2.label;
      risk.factors = v2.factors; risk.detail = v2.detail; risk.model = v2.model;
      risk.bucket = v2.bucket; risk.breakRate = v2.breakRate; risk.advice = v2.advice;
      risk.openChg = v2.openChg; risk.minsFromOpen = v2.minsFromOpen;
      risk.board = v2.board; risk.boardZt = v2.boardZt; risk.boardZtKnown = v2.boardZtKnown;
      risk.earlyAmt = v2.earlyAmt;
    }
    // v26：维护当前封板风险状态（未封板则清空），供 emitAlert 做买入过滤判定
    if (sealedOK && risk) {
      S.sealRiskState[s.code] = risk;
      // v38：首次触板瞬间锁定风险快照——之后盘中量比/板块/累计额继续变化，
      // 也不会让同一只票的风险分反复漂移（预警文案与风控页口径一致）。
      if (!S.riskLocked[s.code]) {
        S.riskLocked[s.code] = JSON.parse(JSON.stringify(risk));
        S.riskLocked[s.code].lockedAt = new Date().toTimeString().slice(0, 8);
      }
    } else {
      delete S.sealRiskState[s.code];
      S.sealArmed[s.code] = true;   // v42：开板即重新武装，回封可独立预警
      // 不在开板时释放锁定：当日一旦触板即定格，避免开板→回封反复重算导致分数漂移
    }
    if (sealedOK) S.sealArmed[s.code] = false;
    const sealLabel = sealedOK
      ? '触及涨停·' + risk.label + (risk.factors.length ? '（' + risk.factors.join('、') + '）' : '')
      : '触及涨停';
    cond.sealed_limit = { ok: sealedOK, on: ruleOn('sealed_limit'), label: sealLabel, level: 'critical', meta: { limit: lp, amount: q.amount, risk, freshSeal: sealedOK && wasArmed } };
    cond.near_limit = { ok: nearOK, on: ruleOn('near_limit'), label: '即将封板 距涨停' + round(gapPct, 1) + '%（阈值' + t.nearLimit + '%）', level: 'critical', meta: { limit: lp } };

    const sysOK = S.index.ok && lowOK;

    // 逐条 AND/OR：OR 条件的命中即独立预警；AND 条件需整组同时命中才发一条共振预警
    const ids = ['market_above_ma20', 'market_up_05', 'low_position', 'bias_under_5', 'volume_mild', 'fast_rise', 'sealed_limit', 'near_limit'];
    const enabled = ids.filter(k => cond[k] && cond[k].on);
    const orIds = enabled.filter(k => ruleMode(k) === 'OR');
    const andIds = enabled.filter(k => ruleMode(k) === 'AND');

    // OR 组：任一命中独立预警（封板/临近封板互斥，封板优先）
    orIds.forEach(k => {
      if (!cond[k].ok) return;
      if (k === 'near_limit' && orIds.indexOf('sealed_limit') >= 0 && cond.sealed_limit.ok) return;
      hits.push({ id: k, label: cond[k].label, level: cond[k].level, meta: cond[k].meta, tip: cond[k].tip });
    });
    if (sysOK) hits.push({ id: 'system_b', label: '系统B信号', level: 'system' });

    // AND 组：全部 AND 条件同时满足才共振；封板/临近封板二者取其一即可
    if (andIds.length) {
      const sealOn = andIds.indexOf('sealed_limit') >= 0 || andIds.indexOf('near_limit') >= 0;
      const sealOK = cond.sealed_limit.ok || cond.near_limit.ok;
      const baseIds = andIds.filter(k => k !== 'sealed_limit' && k !== 'near_limit');
      const allBaseOK = baseIds.every(k => cond[k].ok);
      if (allBaseOK && (!sealOn || sealOK)) {
        const passed = baseIds.filter(k => cond[k].ok).map(k => cond[k].label);
        if (sealOn && sealOK) passed.push(cond.sealed_limit.ok ? '触及涨停' : cond.near_limit.label);
        const level = (cond.sealed_limit.ok || cond.near_limit.ok) ? 'critical' : (cond.fast_rise.ok ? 'warning' : 'system');
        hits.push({ id: 'combo_and', label: 'AND共振·' + passed.join('+'), level, meta: rise });
      }
    }
    return { stock: s, quote: q, ind, rise, hits, sysOK, lowOK, cond };
  }

  /* ---------- 预警 + 日志 ---------- */
  // v26：买入/打板导向提醒——高风险秒板时这些提醒会被拦截，只保留风险提醒本身(sealed_limit)
  const BUY_INTENT_IDS = {
    fast_rise: 1, near_limit: 1, combo_and: 1, board_sync: 1, board_core_sync: 1,
    combo_board_and: 1, system_b: 1, low_position: 1, bias_under_5: 1, volume_mild: 1,
    market_above_ma20: 1, market_up_05: 1
  };
  /** v26/v32：给定股票是否应拦截该买入导向提醒
   *  v32：高风险(high)/极高风险(extreme) 均拦截；板块涨停0家一票否决（板块数据已知时） */
  function buyFilterBlocked(code, hitId) {
    if (S.thresholds.sealRiskFilterBuy === 0) return false;
    if (!BUY_INTENT_IDS[hitId]) return false;
    const rs = S.sealRiskState[code];
    if (!rs) return false;
    if (rs.level === 'high' || rs.level === 'extreme') return true;
    // v32：板块涨停0家一票否决（仅当V2模型且板块数据已加载，避免未知板块误伤）
    if (rs.model === 'v32' && rs.boardZtKnown && rs.boardZt === 0) return true;
    return false;
  }
  function emitAlert(evalItem, hit) {
    // v26：高风险秒板买入过滤——封板瞬间判为高风险时，拦截一切买入/打板导向提醒，
    // 只让风险提醒(sealed_limit)透出，避免"秒板炸板风险"与"可打板提醒"同时出现自相矛盾。
    if (buyFilterBlocked(evalItem.stock.code, hit.id)) {
      const rs = S.sealRiskState[evalItem.stock.code];
      logEvent('system', '【买入过滤】' + evalItem.stock.name + '(' + evalItem.stock.code + ') 高风险秒板，已拦截「' + hit.id + '」买入提醒（风险分' + rs.score + '）', { risk: rs, blocked: hit.id });
      emit('update', snapshot());
      return;
    }
    const key = evalItem.stock.code + '_' + hit.id;
    const now = Date.now();
    // v42：按「上次告警所处时段」决定快升冷却，消除 10:00 从3分钟跳回30分钟造成的
    // 10:00~10:30 预警黑洞；全天快升冷却收紧到5分钟，其他类型维持用户设定冷却。
    let cd = S.thresholds.cooldown || 0;
    if (hit.id === 'fast_rise') {
      cd = S.alertEarlyKeys[key] ? Math.min(3, cd) : Math.min(5, cd);
    } else if (hit.id === 'sealed_limit' && hit.meta && hit.meta.freshSeal) {
      cd = 0;   // 开板→回封是新的触板事件，不受上轮30分钟冷却压制
    }
    if (now - (S.alertKeys[key] || 0) < cd * 60000) return;
    S.alertKeys[key] = now;
    S.alertEarlyKeys[key] = isEarlySession(now);

    // v30：板块联动类预警附带「联动核心个股」名单（同步放量上涨的成分股）
    const linkedCores = (hit.meta && hit.meta.linkedCores) || [];
    const tip = tipFor(hit.id, (hit.meta && hit.meta.risk) || null)
      + (linkedCores.length ? '｜联动核心：' + linkedCores.map(x => x.name + ' +' + x.chg.toFixed(1) + '%(量比' + x.volRatio.toFixed(1) + ')').join('、') : '');
    const alert = {
      id: key + '_' + now,
      time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      ts: now,
      code: evalItem.stock.code,
      name: evalItem.stock.name,
      level: hit.level,
      type: hit.id,
      label: hit.label,
      price: evalItem.quote.price,
      chg: evalItem.quote.chg,
      pos60: evalItem.ind ? evalItem.ind.pos60 : null,
      bias: evalItem.ind ? evalItem.ind.bias : null,
      rise: hit.meta || null,
      sealRisk: (hit.meta && hit.meta.risk) || null,
      sealProcess: (hit.meta && hit.meta.process) || null,
      linkedCores: linkedCores.length ? linkedCores : null,
      tip
    };
    S.alerts.unshift(alert);
    if (S.alerts.length > 200) S.alerts.pop();
    S.stats.alertsToday++;
    saveAlertHistory();   // 持久化：重进APP信号时间保留、不重复弹
    emit('alert', alert);
    if (typeof Notify !== 'undefined') Notify.send(alert);
    // 记录完整日志
    logEvent('alert', alert.name + '(' + alert.code + ') ' + alert.label, {
      level: alert.level, price: alert.price, chg: alert.chg, pos60: alert.pos60,
      bias: alert.bias, rise: alert.rise, sealRisk: alert.sealRisk, linkedCores: alert.linkedCores, reason: alert.tip
    });
  }

  /* v32：盘中过程信号巡检——对当前封板股检查开板次数/守板占比，恶化时发撤离提醒 */
  function checkSealProcess() {
    const codes = Object.keys(S.sealRiskState);
    if (!codes.length) return 0;
    let n = 0;
    codes.forEach(code => {
      const sig = sealProcessSignal(code);
      if (!sig) return;
      const s = activePool().find(x => x.code === code);
      const q = S.quotes[code];
      if (!s || !q) return;
      const lvl = sig.breaks >= 2 || sig.holdRatio < 50 ? 'critical' : 'warning';
      const ev = { stock: s, quote: q, ind: S.indicators[code], rise: null };
      emitAlert(ev, {
        id: 'seal_process_exit', level: lvl,
        label: '封板恶化·' + sig.signal,
        meta: { process: sig, risk: S.sealRiskState[code] }
      });
      n++;
    });
    return n;
  }

  function tipFor(id, risk) {
    const map = {
      fast_rise: '快速拉升，关注是否封板；未封板不追高，等回踩或封板确认',
      sealed_limit: risk && risk.model === 'v32'
        ? (function () {
            const head = '⚠' + risk.label + '（风险分' + risk.score + '·历史炸板率' + risk.breakRate + '%）';
            const det = (risk.detail || []).map(d => d.name + '(' + (d.pts > 0 ? '+' : '') + d.pts + ':' + d.why + ')').join('、');
            const gate = (risk.level === 'high' || risk.level === 'extreme' || (risk.boardZtKnown && risk.boardZt === 0))
              ? '系统已拦截同时触发的买入/打板/博弈提醒，本条仅为风险提示。' : '';
            return head + (det ? '｜因子：' + det : '') + '｜' + (risk.advice || '') + gate;
          })()
        : (risk && risk.level === 'high'
          ? '⚠高开秒板炸板高风险（参考德生12/15）：封单不牢即走，切勿追涨停；宁可打回封板不接秒板。系统已按高风险拦截同时触发的买入/打板/博弈提醒，本条仅为风险提示'
          : (risk && risk.level === 'medium'
            ? '中风险：盯紧封单变化与开板次数，封单快速减少或开板立即走，不恋战'
            : '触及涨停，核对首封时间/封单额/开板次数；符合打板条件再考虑')),
      near_limit: '临近涨停，盯盘口封单变化，准备打板预警',
      system_b: '最优系统条件满足：低位+大盘小涨，优先关注该股分时拉升',
      low_position: '处于60日低位区间，符合系统位置要求',
      bias_under_5: '乖离较小，未被爆炒',
      volume_mild: '温和放量，量能健康',
      board_sync: '所属板块整体放量拉升且资金净流入，板块共振增强个股上攻概率',
      board_core_sync: '板块内多只核心股同步放量拉升，题材效应扩散，重点关注龙头',
      combo_and: 'AND共振：所有标记为AND的条件同时满足，多因子确认，优先关注',
      combo_board_and: '板块AND共振：板块整体拉升且核心股同步，题材效应确认，重点关注龙头',
      seal_process_exit: '盘中守板恶化：开板次数增加或守板时长占比跌破50%（历史此类炸板率94.7%），封单转弱立即减仓撤离，不恋战'
    };
    return map[id] || '';
  }

  /* ---------- 轮询主循环（异步 + 互斥） ----------
   * 行情刷新常驻（与监控开关解耦）：打开APP即刷新行情用于展示，
   * 只有 S.running=true 时才做预警判定，避免"初始化后行情不刷新"。
   */
  async function tick() {
    // v31：原生每5秒唤醒可能与自调度 tick 撞车。旧版直接 return 会丢掉这一轮唤醒，
    // 在网络慢/分时加载久时造成漏报；改为排队，上一轮结束后补跑一次。
    if (S.ticking) { S.tickPending = true; return; }
    S.ticking = true;
    const t0 = Date.now();
    heartbeat();   // v31：心跳前置——即使卡在网络请求，watchdog 也能看到 JS 引擎存活
    S.stats.earlySession = isEarlySession();   // v41：早盘加密状态对外可见
    try {
      const pool = activePool();
      const nowMs = Date.now();
      // v24：行情按 pollInterval、分时按 minuteInterval 各自节流，两个周期真正独立
      const needQuote = nowMs - (S.lastQuoteLoad || 0) >= (S.pollInterval || CONFIG.poll.quoteMs);
      if (needQuote) {
        const quoteOK = await loadQuotes();
        S.lastQuoteLoad = nowMs;
        S.stats.scanned = pool.length;
        S.stats.lastQuoteTs = Date.now();
        if (quoteOK !== false) S.stats.quoteFails = 0;   // v39：失败时保留退避计数
      }
      heartbeat();   // 心跳：证明 JS 引擎仍在运行（原生 watchdog 依赖此值）

      // v31/v39：每轮做「封板快评」——只依赖行情快照，不等分时/板块慢请求。
      // 不再绑定 needQuote：即使行情节流或沿用上次快照，也能第一时间捕捉封板/临近封板。
      if (S.running) quickEval();

      // 首板卖出策略监控：T+1 按三档策略到点触发报警（自带 enabled 开关，独立于主监控判定）
      // 板块联动数据低频补拉（每 boardMs），供「高开≥6%博弈连板」三条件门控
      if (typeof SellMonitor !== 'undefined' && SellMonitor.enabled() &&
          Date.now() - (S.lastSellBoardLoad || 0) >= CONFIG.poll.boardMs) {
        S.lastSellBoardLoad = Date.now();
        loadBoardsForSellWatch().catch(() => {});
      }
      if (typeof SellMonitor !== 'undefined') {
        try {
          const d = new Date();
          const bl = {};
          Object.keys(S.sellBoardLian).forEach(c => { bl[c] = !!(S.sellBoardLian[c] && S.sellBoardLian[c].lian); });
          SellMonitor.check(S.quotes, {
            indexAbove: !!S.index.above,
            boardLian: bl,
            nowMin: d.getHours() * 100 + d.getMinutes()
          });
        } catch (e) { console.warn('sellmonitor check error', e); }
      }

      // MA20 若仍未加载（首次接口限流失败），每30秒后台重试一次，避免永久显示0
      if (!S.index.ma20 && Date.now() - (S.lastMARetry || 0) >= 30000) {
        S.lastMARetry = Date.now();
        loadIndexMA().catch(() => {});
      }

      const ranked = pool.slice().sort((a, b) =>
        (S.quotes[b.code] ? S.quotes[b.code].chg : -99) - (S.quotes[a.code] ? S.quotes[a.code].chg : -99));
      // v22/v41 候选门槛放宽：原 chg>1.5 会把「高位+小幅异动」的脉冲板(如神驰机电)挡在门外，
      // 导致不加载分时、不算涨速。两条低位进池通道：
      //   a) 自算即时涨速 speed ≥ 门槛——无分时依赖，脉冲瞬间即进候选
      //   b) 涨幅门槛 1.5→0.8；早盘半小时进一步放宽到0.3%，确保开盘急拉全部进池
      const early = isEarlySession();
      const speedGate = early
        ? Math.max(0.25, (num2(S.thresholds.earlyRiseTx) || 0.5) * 0.6)
        : Math.max(0.3, num2(S.thresholds.riseTx) || 0.5);
      const chgGate = early ? 0.3 : 0.8;
      const candidates = ranked.filter(s => {
        const q = S.quotes[s.code];
        if (!q || q.price <= 0) return false;
        const lowOK = S.indicators[s.code] && S.indicators[s.code].pos60 < S.thresholds.lowPos;
        const speedOK = isFinite(q.speed) && q.speed >= speedGate;   // 即时涨速异动（无分时依赖）
        return q.chg > chgGate || speedOK || (lowOK && q.chg > 0) || q.chg >= (early ? 3 : 7);
      });
      S.stats.candidates = candidates.length;

      // 只在监控开启时才拉候选股分时/板块（省流量）；且不必等它完成再渲染行情
      // v24：分时按 minuteInterval 独立节流（默认1s），行情与分时不再绑定同一周期
      const needMinute = nowMs - (S.lastMinuteLoad || 0) >= S.minuteInterval;
      if (S.running) {
        const jobs = [];
        if (needMinute) {
          S.lastMinuteLoad = nowMs;
          jobs.push(loadMinuteFor(candidates));
        }
        // 板块数据每 boardMs 刷新一次
        if (Date.now() - (S.lastBoardLoad || 0) >= CONFIG.poll.boardMs) {
          S.lastBoardLoad = Date.now();
          jobs.push(loadBoardsFor(candidates), scanBoardWatch());
          // v33：拉取通达信公式预警信号（若配置了桥接地址）
          if (S.bridgeUrl) jobs.push(pullTdxSignals());
        }
        Promise.all(jobs.map(p => p.catch(() => {}))).then(() => {
          pool.forEach(s => {
            const ev = evalStock(s);
            if (!ev) return;
            ev.hits.forEach(h => { if (h.level !== 'info') emitAlert(ev, h); });
            // 板块联动判定（仅候选股）
            if (candidates.indexOf(s) >= 0) {
              const bhits = evalBoard(s);
              if (bhits) bhits.forEach(h => {
                const fakeEv = { stock: s, quote: ev.quote, ind: ev.ind, rise: null };
                emitAlert(fakeEv, h);
              });
            }
          });
          // v32：盘中过程信号——已封板股的开板次数/守板占比恶化时给撤离提醒
          if (S.thresholds.sealProcessAlert !== 0) checkSealProcess();
          evalBoardWatchAlerts();   // 板块级预警（行业/概念板块同步拉升）
          emit('update', snapshot());
        }).catch(() => {});
      }
      S.stats.lastTickMs = Date.now() - t0;
      S.stats.tickCount++;
      emit('update', snapshot());     // 行情立即渲染，不等分时
    } catch (e) {
      S.stats.quoteFails++;
      console.warn('tick error', e);
      emit('status', { type: 'error', data: String(e && e.message || e) });
      // 限流时避免高频重试打爆接口：连续失败时退避
      if (S.stats.quoteFails === 1 || S.stats.quoteFails % 4 === 0)
        logEvent('system', '行情刷新失败(' + S.stats.quoteFails + ')：' + (e && e.message || e));
    } finally {
      S.ticking = false;
      // v31：补跑一次被互斥锁挡掉的原生唤醒（多次碰撞只补一轮，避免雪崩）
      if (S.tickPending) {
        S.tickPending = false;
        setTimeout(() => { try { tick(); } catch (e) {} }, 0);
      }
    }
  }

  /** v31/v41：快评——只用当前行情快照判定封板/临近封板/急速拉升，不等待分时与板块慢请求。
   *  早盘半小时靠腾讯/新浪自算即时涨速直接触发 fast_rise，是「不漏早盘急拉」的最后一道保险。
   *  与完整评估共用 emitAlert 的冷却去重，不会重复弹报。 */
  function quickEval() {
    const ids = { sealed_limit: 1, near_limit: 1, fast_rise: 1 };
    let n = 0;
    activePool().forEach(s => {
      const ev = evalStock(s);
      if (!ev) return;
      ev.hits.forEach(h => { if (ids[h.id]) { emitAlert(ev, h); n++; } });
    });
    return n;
  }

  /** v31：原生 watchdog / 网络恢复统一入口——补心跳、确保轮询在跑、触发一次补偿 tick。
   *  即使 JS 自调度被后台冻结或 tick 卡在异步请求，也能由此恢复。 */
  function poke() {
    heartbeat();
    if (!S.timers.quote) startTicker();
    if (S.ticking) { S.tickPending = true; return false; }
    tick();
    return true;
  }

  /** 扫描行业+概念板块涨幅榜 + v27开盘啦题材榜（供板块监控页展示与预警） */
  /** v28：构造板块预警备注——板块内最先涨停股 + 核心大市值个股
   *  @param board 板块对象 {code,name}
   *  @param memberCodes 板块成分股代码集合(Set)
   *  @param ztList 当日涨停池 [{code,name,firstTime,boards,theme}]
   *  @param coreStocks 按市值降序的成分股 [{code,name,marketCap,chg}]
   *  @param n 核心股数量
   *  返回 {firstSeal, coreText, remark}，firstSeal={code,name,firstTime,boards}或null */
  /** v30：联动核心个股——板块内当日「同步放量上涨」的成分股（动态核心，区别于按市值排序的静态大市值龙头）
   *  口径与 board_core_sync 条件一致：涨幅≥boardChgMin 且 量比≥boardVolRatio；按涨幅降序取前n。 */
  function buildLinkedCores(top, cfg, n) {
    cfg = cfg || {}; n = n || 5;
    const chgMin = num2(cfg.boardChgMin) || 1.5;
    const volMin = num2(cfg.boardVolRatio) || 1.5;
    const list = (top || []).filter(x => x && x.code && (x.chg || 0) >= chgMin && (x.volRatio || 0) >= volMin)
      .slice().sort((a, b) => (b.chg || 0) - (a.chg || 0))
      .slice(0, n)
      .map(x => ({
        code: x.code, name: x.name || x.code, chg: round(x.chg, 2),
        volRatio: round(x.volRatio, 2), mainNet: x.mainNet || 0, marketCap: x.marketCap || 0
      }));
    const text = list.map(x => x.name + '(' + x.code + ') +' + x.chg.toFixed(1) + '% 量比' + x.volRatio.toFixed(1)).join('、');
    return { list, text };
  }

  function buildBoardRemark(board, memberCodes, ztList, coreStocks, n) {
    n = n || 3;
    // 最先涨停：涨停池中属于本板块成分股的，按首封时间升序取最早
    let firstSeal = null;
    const inBoard = (ztList || []).filter(z => z && memberCodes && memberCodes.has(z.code) && z.firstTime && z.firstTime !== '--:--:--');
    if (inBoard.length) {
      const sorted = inBoard.slice().sort((a, b) => String(a.firstTime).localeCompare(String(b.firstTime)));
      const f = sorted[0];
      firstSeal = { code: f.code, name: f.name, firstTime: f.firstTime, boards: f.boards || 1 };
    }
    // 核心大市值个股：按市值降序取前n
    const cores = (coreStocks || []).slice().sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0)).slice(0, n);
    const fmtCap = v => v >= 1e12 ? (v / 1e12).toFixed(2) + '万亿' : (v >= 1e8 ? (v / 1e8).toFixed(1) + '亿' : (v >= 1e4 ? (v / 1e4).toFixed(0) + '万' : String(v)));
    const coreText = cores.map(c => c.name + '(' + fmtCap(c.marketCap || 0) + ')').join('、');
    let remark = '';
    if (firstSeal) remark += '最先涨停：' + firstSeal.name + '(' + firstSeal.code + ') ' + firstSeal.firstTime + (firstSeal.boards > 1 ? ' ' + firstSeal.boards + '板' : '') + '；';
    if (coreText) remark += '核心大市值：' + coreText;
    return { firstSeal, cores, coreText, remark };
  }

  async function scanBoardWatch() {
    const [ind, con, kpl] = await Promise.all([
      API.fetchBoardList('industry', 30).catch(() => []),
      API.fetchBoardList('concept', 30).catch(() => []),
      (API.fetchKplReasonDay ? API.fetchKplReasonDay('').catch(() => []) : Promise.resolve([]))
    ]);
    S.boardWatch.industry = ind || [];
    S.boardWatch.concept = con || [];
    // 开盘啦题材榜：按题材内涨停家数降序，附带涨停原因摘要
    if (kpl && kpl.length) {
      S.boardWatch.kpl = kpl.map(b => {
        const stocks = b.stocks || [];
        const reasons = stocks.map(s => s.reason || s.theme).filter(Boolean);
        return {
          code: b.boardCode || ('KPL_' + b.boardName), name: b.boardName,
          chg: 0, mainNet: 0, upCount: stocks.length, downCount: 0,
          count: stocks.length,
          topStocks: stocks.slice(0, 5).map(s => ({ code: s.code, name: s.name, chg: s.chg })),
          reason: reasons[0] ? reasons[0].slice(0, 60) : (b.explain || ''),
          source: 'kpl'
        };
      }).sort((a, b) => b.count - a.count);
      if (S.lastKplBoardCount !== S.boardWatch.kpl.length) {
        S.lastKplBoardCount = S.boardWatch.kpl.length;
        logEvent('system', '已载入开盘啦异动题材榜 ' + S.boardWatch.kpl.length + ' 个题材');
      }
    }
    // v28：为行业/概念涨幅榜前8板块预取"最先涨停股+核心大市值股"备注
    // v30：同批成分股再算「联动核心个股」，避免重复请求
    if (S.thresholds.boardRemarkDetail !== 0 || S.thresholds.boardLinkedCore !== 0) {
      try {
        const zt = await API.fetchLimitUpPool().catch(() => null);
        const ztList = (zt && zt.list) || [];
        const topBoards = [].concat(
          (S.boardWatch.industry || []).slice(0, 8).map(b => ({ ...b, _type: 'industry' })),
          (S.boardWatch.concept || []).slice(0, 8).map(b => ({ ...b, _type: 'concept' }))
        );
        await Promise.all(topBoards.map(async b => {
          try {
            const [members, cores] = await Promise.all([
              API.fetchBoardTopStocks(b.code, 60).catch(() => []),
              (S.thresholds.boardRemarkDetail !== 0 && API.fetchBoardCoreStocks)
                ? API.fetchBoardCoreStocks(b.code, S.thresholds.boardCoreCapN || 3).catch(() => [])
                : Promise.resolve([])
            ]);
            const memberCodes = new Set((members || []).map(m => m.code));
            const detail = S.thresholds.boardRemarkDetail !== 0
              ? buildBoardRemark(b, memberCodes, ztList, cores, S.thresholds.boardCoreCapN || 3)
              : { firstSeal: null, cores: [], remark: '' };
            const linked = S.thresholds.boardLinkedCore !== 0
              ? buildLinkedCores(members, S.thresholds, S.thresholds.boardLinkedCoreN || 5)
              : { list: [], text: '' };
            const remark = [detail.remark, linked.list.length ? '联动核心：' + linked.text : ''].filter(Boolean).join('；');
            const arr = S.boardWatch[b._type] || [];
            const target = arr.find(x => x.code === b.code);
            if (target) {
              target.firstSeal = detail.firstSeal; target.cores = detail.cores;
              target.linkedCores = linked.list; target.remark = remark;
            }
          } catch (e) {}
        }));
      } catch (e) {}
    }
  }

  /** 板块级预警：行业/概念板块放量拉升 + v27开盘啦题材涨停家数异动 */
  function evalBoardWatchAlerts() {
    const cfg = S.thresholds;
    // v27：开盘啦题材榜——题材内涨停家数达阈值即报题材异动（含涨停原因）
    (S.boardWatch.kpl || []).forEach(b => {
      if ((b.count || 0) < (cfg.boardKplMin || 3)) return;
      const key = 'board_kpl_' + b.code;
      const now = Date.now();
      if (now - (S.alertKeys[key] || 0) < (cfg.cooldown || 30) * 60000) return;
      S.alertKeys[key] = now;
      const alert = {
        id: key + '_' + now, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }), ts: now,
        code: b.code, name: b.name, level: 'warning', type: 'board_kpl',
        label: '开盘啦题材异动·' + b.name + ' ' + b.count + '股涨停',
        price: 0, chg: b.chg || 0,
        tip: '题材「' + b.name + '」涨停' + b.count + '只（开盘啦），' + (b.reason ? '催化：' + b.reason : '关注题材内核心个股'),
        kpl: { count: b.count, reason: b.reason, topStocks: b.topStocks }
      };
      S.boardAlerts.unshift(alert);
      S.alerts.unshift(alert);
      if (S.alerts.length > 200) S.alerts.pop();
      S.stats.alertsToday++;
      saveAlertHistory();
      emit('alert', alert);
      if (typeof Notify !== 'undefined') Notify.send(alert);
      logEvent('alert', alert.name + ' ' + alert.label, { level: 'warning', kpl: alert.kpl, reason: alert.tip });
    });
    ['industry', 'concept'].forEach(type => {
      (S.boardWatch[type] || []).slice(0, 8).forEach(b => {
        if (b.chg < (cfg.boardChgMin || 1.5)) return;
        if (b.mainNet <= 0) return;
        const key = 'board_' + type + '_' + b.code;
        const now = Date.now();
        if (now - (S.alertKeys[key] || 0) < (cfg.cooldown || 30) * 60000) return;
        S.alertKeys[key] = now;
        const alert = {
          id: key + '_' + now, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }), ts: now,
          code: b.code, name: b.name, level: 'warning', type: 'board_' + type,
          label: (type === 'industry' ? '行业' : '概念') + '板块放量拉升 ' + round(b.chg, 1) + '%',
          price: 0, chg: b.chg,
          tip: '板块整体涨幅' + round(b.chg, 1) + '%、主力净流入' + (b.mainNet / 1e8).toFixed(1) + '亿，关注板块内核心个股同步机会'
            + (b.remark ? '｜' + b.remark : ''),
          linkedCores: b.linkedCores && b.linkedCores.length ? b.linkedCores : null,
          boardDetail: (b.remark || (b.linkedCores && b.linkedCores.length))
            ? { firstSeal: b.firstSeal, cores: b.cores, linkedCores: b.linkedCores || [], remark: b.remark || '' } : null
        };
        S.boardAlerts.unshift(alert);
        S.alerts.unshift(alert);
        if (S.alerts.length > 200) S.alerts.pop();
        S.stats.alertsToday++;
        saveAlertHistory();
        emit('alert', alert);
        if (typeof Notify !== 'undefined') Notify.send(alert);
        logEvent('alert', alert.name + ' ' + alert.label, { level: 'warning', chg: alert.chg, reason: alert.tip });
      });
    });
  }

  /** 启动常驻行情轮询（APP打开即调用，与监控开关无关）
   *  自适应退避：连续失败时拉长间隔，避免限流时高频重试打爆接口 */
  function scheduleNext() {
    const fails = S.stats.quoteFails;
    // v24：tick 频率取「行情周期」与「分时周期」最小值，保证分时设1s时每秒跑一轮；
    // 各数据各自节流（needQuote/needMinute），不会因高频 tick 而重复拉行情。
    const q = S.pollInterval || CONFIG.poll.quoteMs;
    const m = S.minuteInterval || CONFIG.poll.minuteMs;
    const base = Math.min(q, m);
    // v41：早盘半小时强制1秒调度，无论用户设置的行情/分时周期如何，力保异动不漏
    const earlyBase = isEarlySession() ? 1000 : base;
    const delay = fails === 0 ? earlyBase : Math.min(earlyBase * Math.pow(1.6, Math.min(fails, 5)), 60000);
    S.timers.quote = setTimeout(async () => { await tick(); scheduleNext(); }, delay);
  }
  function startTicker() {
    if (S.timers.quote) return;
    // v31：心跳独立于 tick——后台 WebView 冻结/网络请求卡住时，watchdog 仍能读到存活心跳，
    // 不会再误判引擎停滞而 reload 页面（reload 会打断正在运行的监控）。
    if (!S.timers.heartbeat) S.timers.heartbeat = setInterval(heartbeat, 5000);
    tick().then(scheduleNext).catch(scheduleNext);
  }

  /** 启动监控（仅开启预警判定；行情轮询已由 startTicker 常驻） */
  function start() {
    if (S.running) return;
    // 注意：这里不能调用 loadConfig()——它会用持久化的 autoStart 覆盖状态，
    // 且会重置阈值/规则导致与界面不一致。配置已在模块初始化时载入。
    S.running = true;
    S.autoStart = true;          // 记住"用户希望持续监控"，杀进程/重启后自动恢复
    saveConfig();
    S.stats.startTime = Date.now();
    logEvent('system', '监控已启动 · 模式 ' + API.mode + '（开机/重进将自动恢复）');
    startTicker();
    if (!S.timers.daily) S.timers.daily = setInterval(() => { loadDailyAll(); }, CONFIG.poll.dailyMs);
    tick();  // 立即跑一次预警判定
    emit('status', { type: 'running', data: true });
  }

  /** 停止监控（仅关预警判定；行情继续刷新展示） */
  function stop() {
    S.running = false;
    S.autoStart = false;         // 用户主动停止，重启后不再自动恢复
    saveConfig();
    if (S.timers.daily) { clearInterval(S.timers.daily); delete S.timers.daily; }
    logEvent('system', '监控已停止（行情仍展示，重进不再自动恢复）');
    emit('status', { type: 'running', data: false });
  }

  /** 心跳：写入最近一次成功 tick 的时间戳，供原生 watchdog 判断 JS 引擎是否存活 */
  function heartbeat() {
    try { localStorage.setItem('ygc_last_tick', String(Date.now())); } catch (e) {}
  }

  function snapshot() {
    return {
      running: S.running, index: S.index, stats: S.stats,
      majorIndices: S.majorIndices, boardWatch: S.boardWatch,
      alerts: S.alerts.slice(0, 60),
      rules: Object.assign({}, S.rules),
      ruleModes: Object.assign({}, S.ruleModes),
      thresholds: Object.assign({}, S.thresholds),
      conditionMode: S.conditionMode, riseSource: S.riseSource,
      poolSource: S.poolSource, customPool: S.customPool, pollInterval: S.pollInterval,
      bridgeUrl: S.bridgeUrl, bridgePoolBlock: S.bridgePoolBlock, bridgePoolSync: S.bridgePoolSync,
      syncedPool: S.syncedPool ? { block: S.syncedPool.block, name: S.syncedPool.name, count: S.syncedPool.stocks.length, updated: S.syncedPool.updated } : null,
      bridgeLastSync: S.bridgeLastSync,
      minuteInterval: S.minuteInterval,
      reasonMap: S.reasonMap,
      sealRiskState: Object.assign({}, S.sealRiskState),  // v32：当前封板风险状态供UI徽标
      riskLocked: Object.assign({}, S.riskLocked),        // v38：当日触板锁定快照
      stocks: activePool().map(s => {
        const q = S.quotes[s.code];
        const ind = S.indicators[s.code];
        const r = S.reasonMap[s.code];
        return {
          code: s.code, name: s.name || (q && q.name) || s.code,
          price: q ? q.price : 0, chg: q ? q.chg : 0,
          volRatio: q ? q.volRatio : 0,
          pos60: ind ? ind.pos60 : null,
          bias: ind ? ind.bias : null,
          // v32：当前封板风险徽标
          sealRisk: S.sealRiskState[s.code] || null,
          // 上次涨停原因备注（开盘啦）
          reason: r ? {
            board: r.boardName || r.theme, theme: r.theme,
            short: (r.reason || '').split('；')[0].split(';')[0].slice(0, 24),
            date: r.date
          } : null,
          hit: S.alerts.some(a => a.code === s.code && Date.now() - a.ts < 300000)
        };
      })
    };
  }

  function round(v, n) { const p = Math.pow(10, n); return Math.round(v * p) / p; }

  loadConfig();
  // v24：把持久化的分时周期同步到 API 缓存 TTL（否则设1s但缓存仍10s，刷新无效）
  if (typeof API !== 'undefined' && API.setMinuteCacheTtl) API.setMinuteCacheTtl(S.minuteInterval);
  // 启动即尝试读取本地指标缓存（秒开）
  const cacheHit = loadIndicatorCache();
  // 恢复当日预警历史：信号时间保留，重进APP不重复弹
  loadAlertHistory();

  // 自动恢复监控：上次是"启动"状态且进程被杀/重进，无需用户再点启动。
  // 延迟到主线程空闲后执行，确保 UI 回调已注册、API 已就绪。
  if (S.autoStart) {
    setTimeout(() => {
      try { start(); logEvent('system', '已自动恢复上次监控状态（无需重新点启动）'); }
      catch (e) { logEvent('system', '自动恢复监控失败：' + (e && e.message || e)); }
    }, 800);
  }

  return {
    on, start, stop, tick, toggleRule, setThreshold, setConditionMode, setRiseSource,
    ruleMode, setRuleMode, setAllRuleModes,
    loadDailyAll, loadIndexMA, snapshot, sealRisk, sealRiskV2, sealProcessSignal, checkSealProcess, riskBoard,
    minuteOf, buyFilterBlocked, streakUp, buildBoardRemark, buildLinkedCores,
    loadReasons, pickBoardFor, matchBoardByName,
    setPoolSource, addCustomStock, removeCustomStock, setPollInterval, setMinuteInterval,
    setBridgeUrl, setBridgePoolBlock, syncPoolFromTdx, restoreBuiltinPool, pullTdxSignals,
    clearAlertHistory, scanBoardWatch, heartbeat, localDay, poke, quickEval,
    get state() { return S; },
    get ready() { return Object.keys(S.daily).length > 0 || cacheHit; },
    get cacheHit() { return cacheHit; }
  };
})();
