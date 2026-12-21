/* ============================================================
 * sellmonitor.js — 首板卖出策略实时监控（分时收益率研究最终策略）
 * ============================================================
 * 监控对象：首板界面记录的最近一个交易日「首板前两只」（T日买入）
 * 监控时机：T+1 交易日，随引擎行情轮询逐轮判定，条件满足即触发报警
 *
 * 三档策略（来自「分时交易收益率_前两只首板」研究 + 用户最新修正）：
 *   ① 低开 < 0        → 移动止盈：当日峰值回落 ≥trailLowFall%（默认1%）卖出
 *                        （不再无脑竞价卖，低开后反抽时按峰值回落退出）
 *   ② 平开 0~6%       → 移动止盈：当日峰值回落 ≥trailMidFall%（默认0.5%）卖出
 *   ③ 高开 ≥ 6%       → 三条件同时满足才「博弈连板」并强调控仓：
 *        a) 大盘站上20日线  b) 板块联动≥2只核心股同步  c) 早盘首封(≤09:35)
 *      不满足三条件 → 移动止盈：当日峰值回落 ≥trailHighFall%（默认1%）卖出
 *      （不再直接竞价卖；溢价冲高后回落1%即落袋）
 *      研究依据：无条件博连板全样本仅 -0.27%；封板股+9.2%但未封股大幅拖累，
 *      事前无法分辨，故必须叠加条件 + 控仓，炸板即走、尾盘未封竞价出。
 * 三档回落阈值均来自 CONFIG.thresholds，设置界面可手动改写。
 *
 * 每只票每个信号当日只触发一次（持久化去重，跨交易日自动重置）
 * 触发即：系统通知(Notify) + 完整日志(LOG) + UI回调(update/signal)
 * ============================================================ */
const SellMonitor = (() => {

  const KEY = 'ygc_sell_monitor_v1';
  // 三档峰值回落阈值默认兜底值；实际以 CONFIG.thresholds 为准（设置页可手改）
  const TRAIL_DEFAULT = { low: 1.0, mid: 0.5, high: 1.0 };
  // 博弈连板档起点(%)：用户确认「开盘6%以上博弈连板」
  const LIAN_GATE = 6;
  // 尾盘竞价出时间点(HHMM格式, 与 main.js 的 hm 一致: 14:45 预警 / 14:57 竞价)
  const TAIL_ALERT = 1445;
  const TAIL_AUCTION = 1457;
  // 会回写结算记录的卖出信号（持有/入场类不写）
  // trail_low / trail_high 为本次新增的两档移动止盈；旧信号保留以兼容历史日志与已结算记录
  const EXIT_SIGS = ['low_auction', 'trail_stop', 'high_auction', 'trail_low', 'trail_high', 'broken_board', 'tail_auction'];

  let state = {
    date: '',            // 当前交易日(本地日期 yyyy-mm-dd)，跨日重置
    enabled: true,       // 监控总开关
    fired: {},           // 去重表 key -> 触发时间戳
    runtime: {},         // code -> {peak, sealed, sealTime, sealPrice, firstSeen}
    lastCheck: 0
  };
  const callbacks = { update: [], signal: [] };

  function on(evt, cb) { if (callbacks[evt]) callbacks[evt].push(cb); }
  function emit(evt, data) { (callbacks[evt] || []).forEach(f => { try { f(data); } catch (e) {} }); }

  function localDay(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (raw && typeof raw === 'object') {
        state.enabled = raw.enabled !== false;
        if (raw.date === localDay()) {
          state.fired = raw.fired || {};
          state.date = raw.date;
        }
      }
    } catch (e) {}
    state.date = localDay();
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        date: state.date, enabled: state.enabled, fired: state.fired
      }));
    } catch (e) {}
  }
  load();

  function setEnabled(v) {
    state.enabled = !!v;
    save();
    logEvent('system', '首板卖出策略监控已' + (state.enabled ? '开启' : '关闭'));
    emit('update', view());
    return state.enabled;
  }
  function enabled() { return state.enabled; }

  /** 读取可手改的峰值回落阈值(%)：优先 Engine 设置页持久化值，其次 CONFIG，最后内置默认 */
  function trailThreshold(bucket) {
    const key = bucket === 'low' ? 'trailLowFall'
      : bucket === 'high' ? 'trailHighFall' : 'trailMidFall';
    const src = (typeof Engine !== 'undefined' && Engine.state && Engine.state.thresholds)
      ? Engine.state.thresholds
      : (typeof CONFIG !== 'undefined' && CONFIG.thresholds ? CONFIG.thresholds : {});
    const v = parseFloat(src[key]);
    return (isFinite(v) && v > 0) ? v : TRAIL_DEFAULT[bucket];
  }

  /** 今日待卖 = 最近一个「非今日」记录日的首板前两只 */
  function watchList() {
    if (typeof Record === 'undefined') return [];
    const today = localDay().replace(/-/g, '');
    const days = Record.all(); // 按日期倒序
    const rec = days.find(d => d.date !== today);
    if (!rec) return [];
    return (rec.items || []).map(it => Object.assign({}, it, { buyDate: rec.date }));
  }

  function limitPrice(code, prevClose, name) {
    if (!prevClose) return 0;
    let rate = /^30/.test(code) || /^688/.test(code) ? 0.20 : 0.10;
    if (/ST/i.test(name || '')) rate = 0.05;
    return Math.round(prevClose * (1 + rate) * 100) / 100;
  }
  function openChg(q) {
    if (!q || !q.prevClose || !q.open) return 0;
    return (q.open - q.prevClose) / q.prevClose * 100;
  }
  function bucket(chg) { return chg < 0 ? 'low' : (chg < LIAN_GATE ? 'mid' : 'high'); }

  function once(code, sig) {
    const key = state.date + '_' + code + '_' + sig;
    if (state.fired[key]) return false;
    state.fired[key] = Date.now();
    save();
    return true;
  }
  function firedAt(code, sig) { return state.fired[state.date + '_' + code + '_' + sig] || null; }

  /** 统一触发：通知 + 日志 + 回调 */
  function fire(it, q, sig, level, label, tip, extra) {
    if (!once(it.code, sig)) return false;
    const ts = Date.now();
    const time = new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
    const chg = q ? q.chg : 0;
    const alert = {
      id: 'sell_' + state.date + '_' + it.code + '_' + sig,
      time, ts, code: it.code, name: it.name || it.code,
      level, type: 'sell_' + sig, label,
      price: q ? q.price : 0, chg, tip,
      sell: true, bucket: bucket(openChg(q))
    };
    // 关键：卖出信号回写结算记录，避免“日志已止盈、结算仍按开盘价”
    if (EXIT_SIGS.indexOf(sig) >= 0 && it.buyDate && typeof Record !== 'undefined' && Record.applyStrategyExit) {
      const buy = (it.buy > 0) ? it.buy : (q && q.prevClose ? q.prevClose : 0);
      Record.applyStrategyExit(it.buyDate, it.code, {
        price: alert.price, sig, mode: label, time, buy
      });
    }
    if (typeof LOG !== 'undefined') {
      LOG.add({
        type: 'alert',
        message: '【卖出策略·' + (label === undefined ? sig : label) + '】' + (it.name || it.code) + '(' + it.code + ')',
        extra: {
          level, price: alert.price, chg, reason: tip,
          openChg: Number(openChg(q).toFixed(2)), bucket: alert.bucket,
          sellSignal: sig, buyDate: it.buyDate,
          code: it.code, label, prevClose: q ? q.prevClose : 0
        }
      });
    }
    if (typeof Notify !== 'undefined') Notify.send(alert);
    emit('signal', alert);
    emit('update', view());
    return true;
  }

  function logEvent(type, msg) {
    if (typeof LOG !== 'undefined') LOG.add({ type, message: msg });
  }

  /** 早盘首封判定：首封时间 <= 09:35（秒板/早盘首封） */
  function isEarlySeal(it) {
    const t = (it && it.firstTime) || '';
    const m = t.match(/(\d{1,2}):(\d{2})/);
    if (!m) return false;
    const hm = parseInt(m[1], 10) * 100 + parseInt(m[2], 10);
    return hm <= 935;
  }

  /** 三条件博弈连板门控：大盘站上20日线 + 板块联动≥2 + 早盘首封
   *  @returns {ok:boolean, indexAbove:bool, boardLian:bool, earlySeal:bool, missing:string}
   */
  function lianGate(it, ctx) {
    const indexAbove = !!ctx.indexAbove;
    const boardLian = !!(ctx.boardLian && ctx.boardLian[it.code]);
    const earlySeal = isEarlySeal(it);
    const missing = [];
    if (!indexAbove) missing.push('大盘未站上20日线');
    if (!boardLian) missing.push('板块联动不足2只');
    if (!earlySeal) missing.push('非早盘首封(>' + ((it && it.firstTime) || '?') + ')');
    return { ok: indexAbove && boardLian && earlySeal,
             indexAbove, boardLian, earlySeal, missing: missing.join('、') };
  }

  /** 主判定：由 Engine.tick() 每轮调用
   *  @param quotes 实时行情字典 code->quote
   *  @param ctx    { indexAbove:大盘是否站上20日线, boardLian:{code:bool}, nowMin:当前时分(HHMM) }
   */
  function check(quotes, ctx) {
    state.lastCheck = Date.now();
    if (!state.enabled) return;
    ctx = ctx || {};
    const nowMin = ctx.nowMin != null ? ctx.nowMin
      : (new Date().getHours() * 100 + new Date().getMinutes());  // HHMM 格式，与 main.js 一致
    const list = watchList();
    if (!list.length) { emit('update', view()); return; }

    list.forEach(it => {
      const q = quotes && quotes[it.code];
      if (!q || !q.price || q.price <= 0) return; // 停牌/无行情跳过
      const rt = state.runtime[it.code] || (state.runtime[it.code] = {});
      const oc = openChg(q);
      const b = bucket(oc);
      // 缓存档位：行情在两次轮询间被清空时，视图仍能正确回显
      rt.openChg = oc; rt.bucket = b;
      const lp = limitPrice(it.code, q.prevClose, it.name);
      const isTradeTime = (nowMin >= 925 && nowMin <= 1130) || (nowMin >= 1300 && nowMin <= 1500);

      // 三档共用：持续跟踪当日峰值与回落幅度（非交易时段也更新，但不出信号）
      const high = Math.max(q.high || 0, q.price, rt.peak || 0);
      rt.peak = high;
      const fall = high > 0 ? (high - q.price) / high * 100 : 0;
      rt.fall = Number(fall.toFixed(2));
      const trail = trailThreshold(b);

      // 首次进入提示（每档一次，system 级，不打扰）
      if (!rt['enter_' + b]) {
        rt['enter_' + b] = true;
        const enterTip = b === 'low'
          ? '低开<0：改为移动止盈，当日峰值回落' + trail + '%即卖出（不再无脑竞价卖）'
          : (b === 'mid'
            ? '平开0~6%：移动止盈，当日峰值回落' + trail + '%即卖出'
            : '开盘≥6%：三条件齐才小仓博连板；否则移动止盈，峰值回落' + trail + '%即卖出');
        logEvent('system', '首板卖出监控[' + (it.name || it.code) + '] 进入' +
          (b === 'low' ? '低开移动止盈' : b === 'mid' ? '移动止盈' : '高开条件博连板/移动止盈') + '档：' + enterTip);
      }

      if (!isTradeTime) return; // 非交易时段只更新峰值，不触发卖出

      if (b === 'low') {
        // ① 低开<0：移动止盈，峰值回落 ≥trailLowFall% 卖出
        if (rt.peak && fall >= trail) {
          fire(it, q, 'trail_low', 'critical', '低开·回落' + trail + '%止盈',
            '低开' + oc.toFixed(2) + '%；自当日峰值' + high.toFixed(2) + '回落' + fall.toFixed(2) +
            '%（≥' + trail + '%），按移动止盈卖出',
            { peak: high, fall, threshold: trail, openChg: oc });
        }
      } else if (b === 'mid') {
        // ② 平开0~6%：移动止盈，峰值回落 ≥trailMidFall% 卖出
        if (rt.peak && fall >= trail) {
          fire(it, q, 'trail_stop', 'critical', '回落' + trail + '%·止盈卖出',
            '自峰值' + high.toFixed(2) + '回落' + fall.toFixed(2) + '%（≥' + trail + '%），移动止盈卖出',
            { peak: high, fall, threshold: trail });
        }
      } else {
        // ③ 高开≥6%：三条件同时满足才博弈连板(控仓)
        const gate = lianGate(it, ctx);
        rt.gate = gate;
        const sealed = lp > 0 && q.price >= lp * 0.998;

        if (!gate.ok) {
          // 不满足博弈连板 → 移动止盈，峰值回落 ≥trailHighFall% 卖出
          if (rt.peak && fall >= trail) {
            fire(it, q, 'trail_high', 'critical', '高开未博连板·回落' + trail + '%止盈',
              '开盘' + oc.toFixed(2) + '% 不满足博弈连板三条件(' + gate.missing +
              ')；自当日峰值' + high.toFixed(2) + '回落' + fall.toFixed(2) + '%（≥' + trail + '%），移动止盈卖出',
              { peak: high, fall, threshold: trail, openChg: oc, gate: gate });
          }
        } else {
          // 三条件满足：才提示博弈连板，并强调控仓
          if (!rt['lian_enter']) {
            rt['lian_enter'] = true;
            fire(it, q, 'lian_start', 'warning', '三条件齐·可博弈连板(控仓)',
              '高开' + oc.toFixed(2) + '% 且满足【大盘站20日线+板块联动≥2+早盘首封' +
              (it.firstTime ? '(' + it.firstTime + ')' : '') + '】，可小仓博弈；封板持有、炸板即走',
              { gate: gate });
          }
          if (sealed) {
            if (!rt.sealed) {
              rt.sealed = true; rt.sealTime = new Date().toLocaleTimeString('zh-CN', { hour12: false }); rt.sealPrice = q.price;
              fire(it, q, 'sealed_hold', 'critical', '已封板·持有博连板',
                '封板价' + q.price.toFixed(2) + '，小仓持有博连板；盯封单，开板即走',
                { sealTime: rt.sealTime });
            }
          } else if (rt.sealed) {
            // 曾封板后回落 → 炸板
            fire(it, q, 'broken_board', 'critical', '炸板·警惕',
              '曾于' + rt.sealTime + '封板，现价' + q.price.toFixed(2) + '已开板，连板失败风险，立即卖出',
              { sealTime: rt.sealTime });
            rt.sealed = false;
          }
          // 尾盘未封板 → 竞价出
          if (nowMin >= TAIL_ALERT && !sealed) {
            fire(it, q, 'tail_auction', 'critical', '连板失败·尾盘竞价出',
              nowMin >= TAIL_AUCTION ? '已近尾盘竞价，未封板按策略竞价卖出' : '尾盘仍未封板，按策略准备集合竞价卖出',
              { nowMin });
          }
        }
      }
    });
    emit('update', view());
  }

  /** 供 UI 渲染的视图 */
  function view() {
    const list = watchList();
    const rows = list.map(it => {
      const q = (typeof Engine !== 'undefined') ? (Engine.state.quotes[it.code] || {}) : {};
      const rt = state.runtime[it.code] || {};
      const hasQuote = !!(q && q.open && q.prevClose);
      const oc = hasQuote ? openChg(q) : (rt.openChg || 0);
      const b = hasQuote ? bucket(oc) : (rt.bucket || bucket(oc));
      const sigs = ['trail_low', 'trail_stop', 'trail_high', 'low_auction', 'high_auction',
        'lian_start', 'sealed_hold', 'broken_board', 'tail_auction']
        .map(s => ({ sig: s, ts: firedAt(it.code, s) })).filter(x => x.ts);
      const gate = rt.gate;
      return {
        code: it.code, name: it.name || it.code, rank: it.rank,
        firstTime: it.firstTime, buy: it.buy, buyDate: it.buyDate,
        price: q.price || 0, chg: q.chg || 0, openChg: Number(oc.toFixed(2)),
        bucket: b, bucketName: b === 'low' ? '低开移动止盈' : b === 'mid' ? '移动止盈'
          : (gate && gate.ok ? '条件博连板' : '高开移动止盈'),
        trailThr: trailThreshold(b),
        peak: rt.peak || 0, fall: rt.fall || 0, sealed: !!rt.sealed, sealTime: rt.sealTime || '',
        gateOk: gate ? gate.ok : false, gateMissing: gate ? gate.missing : '',
        signals: sigs,
        lastSignal: sigs.length ? sigs[0] : null
      };
    });
    return { enabled: state.enabled, date: state.date, rows, lastCheck: state.lastCheck };
  }

  return {
    on, check, view, watchList, setEnabled, enabled,
    get state() { return state; }
  };
})();
