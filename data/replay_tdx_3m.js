/* 通达信最近3个月 1分钟/5分钟分时全池回放（v42 自调试工具）
 * 直接读取 D:/new_tdx/vipdoc 二进制 .lc1/.lc5/.day，驱动真实 api.js + engine.js，
 * 检验早盘半小时与全天急速拉升、触板预警的召回率与首报延迟，输出漏报明细。
 * 用法: node data/replay_tdx_3m.js [样本股数] [最近交易日数]
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const TDX = require('./tdx_reader');
const ROOT = path.join(__dirname, '..');
const apiSrc = fs.readFileSync(path.join(ROOT, 'app', 'api.js'), 'utf8');
const engSrc = fs.readFileSync(path.join(ROOT, 'app', 'engine.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'app', 'config.js'), 'utf8');
const cfg = vm.runInNewContext(cfgSrc.replace(/const (POOL|CONFIG)\s*=/g, 'var $1 =') + '\n({POOL,CONFIG})', {});
const POOL = cfg.POOL;

const LIMIT_CODES = Number(process.argv[2] || 0);   // 0=全池
const LIMIT_DAYS = Number(process.argv[3] || 0);    // 0=全部3个月
const pool = LIMIT_CODES ? POOL.slice(0, LIMIT_CODES) : POOL;

function makeSandbox(realClock) {
  let clock = realClock;
  const store = {};
  const sb = {
    console: { log() {}, warn() {}, error() {} },
    Date: class ClockDate extends Date {
      constructor(...a) { if (a.length === 0) super(clock); else super(...a); }
      static now() { return clock; }
    },
    Math, JSON, Object, Array, String, Number, Boolean,
    isFinite, parseFloat, parseInt, setTimeout: () => 0, clearTimeout: () => {},
    setInterval: () => 0, clearInterval: () => {}, encodeURIComponent, Promise, RegExp, Error,
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = String(v); } },
    fetch: async () => ({ ok: false, status: 0, text: async () => '' })
  };
  sb.window = sb; sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(cfgSrc, sb);
  vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
  vm.runInContext(engSrc.replace(/return \{\s*\n\s*on, start, stop,/, 'return {\n    emitAlert, evalStock, quickEval, calcRise,\n    on, start, stop,') + '\nthis.__Engine = Engine;', sb);
  return {
    sb, API: sb.__API, E: sb.__Engine,
    setClock(v) { clock = v; }
  };
}
function limitPrice(code, prev, name) {
  let rate = /^(30|688)/.test(code) ? 0.20 : 0.10;
  if (/ST/i.test(name || '')) rate = 0.05;
  return Math.round(prev * (1 + rate) * 100) / 100;
}
function minOf(t) { return parseInt(t.slice(0, 2), 10) * 60 + parseInt(t.slice(3, 5), 10); }
function hhmmss(ms) {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(x => x < 10 ? '0' + x : '' + x).join(':');
}
function dayTs(day8, min) {
  const y = +day8.slice(0, 4), m = +day8.slice(4, 6) - 1, d = +day8.slice(6, 8);
  return new Date(y, m, d, 0, 0, 0).getTime() + min * 60000;
}

const tStart = Date.now();
const perStock = [], missed = [], severeSources = [];
let G = { stocks: 0, days: 0, rushEarly: 0, hitEarly: 0, rushAll: 0, hitAll: 0,
          seal: 0, hitSeal: 0, delaySum: 0, delayN: 0, alerts: 0 };

for (const stock of pool) {
  const code = stock.code, mkt = stock.mkt;
  const daily = TDX.readDay(code, mkt);
  const min1 = TDX.readMin(code, mkt, '1');
  const min5 = TDX.readMin(code, mkt, '5');
  const days = Object.keys(min1).sort();
  if (!days.length || daily.length < 2) continue;
  const chosen = LIMIT_DAYS ? days.slice(-LIMIT_DAYS) : days;
  const prevMap = {};
  for (let i = 1; i < daily.length; i++) prevMap[String(daily[i].date)] = daily[i - 1].close;

  const ctx = makeSandbox(dayTs(chosen[0], 570));
  const E = ctx.E, API = ctx.API;
  E.state.running = true;
  E.state.rules = { fast_rise: true, sealed_limit: true, near_limit: true };
  E.state.ruleModes = { fast_rise: 'OR', sealed_limit: 'OR', near_limit: 'OR' };
  E.state.thresholds = Object.assign({}, E.state.thresholds, { cooldown: 30, earlyRiseTx: 0.5, earlyRise1: 0.8, sealRiskFilterBuy: 0 });
  E.state.poolSource = 'custom';
  E.state.customPool = [stock];

  let alerts = [];
  E.on('alert', a => alerts.push(a));

  let sRushE = 0, sHitE = 0, sRushA = 0, sHitA = 0, sSeal = 0, sHitSeal = 0, sDelay = 0, sDelayN = 0;
  for (const day8 of chosen) {
    const bars = min1[day8];
    const prev = prevMap[day8];
    if (!prev || !bars || bars.length < 30) continue;
    const lp = limitPrice(code, prev, stock.name);
    const open = bars[0].open || bars[0].price;
    // 跨日重置引擎状态（盘中锁定、冷却、告警时间）；api.js 的 txHist 90秒窗口自动过期
    E.state.alertKeys = {};
    E.state.alertEarlyKeys = {};
    E.state.sealArmed = {};
    E.state.riskLocked = {};
    E.state.sealRiskState = {};
    E.state.minute = {};
    E.state.quotes = {};
    E.state.alerts = [];
    API.clearCache();
    alerts = [];

    const dayAlerts = { fast_rise: [], sealed_limit: [], near_limit: [] };
    const metrics = {};
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const barPts = bars.slice(0, i + 1);
      const early = b.min >= 571 && b.min <= 600;
      const ticks = early ? [0, 10, 20, 30, 40, 50] : [50];
      const hitLimit = b.high >= lp - 0.001;
      if (hitLimit && ticks.indexOf(45) < 0) ticks.push(45);   // 触板分钟插入盘中冲高点，贴近真实tick
      let mm = null;
      for (const sec of ticks) {
        // 分钟内用 open→close 线性插值，模拟1分钟内连续价格变化
        const ratio = early ? (sec + 10) / 60 : 1;
        const p = (sec === 45 && hitLimit) ? lp
          : (b.min === 571 && sec === 0 ? open : Math.round((b.open + (b.close - b.open) * ratio) * 100) / 100);
        const ts = dayTs(day8, b.min) + sec * 1000;
        ctx.setClock(ts);
        const speed = API.txSpeed(code, p, ts, open);
        const q = {
          code, name: stock.name, price: p, prevClose: prev, open,
          chg: Math.round((p - prev) / prev * 10000) / 100,
          high: Math.max(b.high, p), low: Math.min(b.low, p),
          volRatio: 2.0, amount: b.cumAmt, speed
        };
        E.state.quotes = { [code]: q };
        E.state.minute = { [code]: barPts };
        E.state.sealRiskState = E.state.sealRiskState || {};
        const ev = E.evalStock(stock);
        const isE = API.isEarlySession(ts);
        const baseCd = E.state.thresholds.cooldown || 0;
        const lastEarly = !!E.state.alertEarlyKeys[code + '_fast_rise'];
        const cdMin = (lastEarly ? Math.min(3, baseCd) : Math.min(5, baseCd)) * 60000;
        const cdLeft = Math.round((cdMin - (ts - (E.state.alertKeys[code + '_fast_rise'] || 0))) / 1000);
        if (!mm || speed > mm.speed) mm = {
          speed, rise1: ev && ev.rise ? ev.rise.r1 : 0,
          volBoost: ev && ev.rise ? ev.rise.volBoost : 0,
          early: isE, cdLeft, fastOK: !!(ev && ev.cond && ev.cond.fast_rise && ev.cond.fast_rise.ok)
        };
        if (ev) ev.hits.forEach(h => {
          if (dayAlerts[h.id]) E.emitAlert(ev, h);
        });
      }
      metrics[b.min] = mm;
    }
    // 汇总本日真实发出的告警时间（严格按事件匹配，不让当天首报覆盖全天所有事件）
    const fr = alerts.filter(a => a.type === 'fast_rise').map(a => minOf(a.time)).sort((a, b) => a - b);
    const sl = alerts.filter(a => a.type === 'sealed_limit' || a.type === 'near_limit').map(a => minOf(a.time)).sort((a, b) => a - b);
    function matchAlert(list, m, ahead, lag) {
      let best = null;
      for (const a of list) {
        if (a >= m - ahead && a <= m + lag) { best = a; break; }
      }
      return best;
    }

    // 真实事件：1分钟涨幅>=1.0%
    for (let i = 1; i < bars.length; i++) {
      const r1 = (bars[i].price - bars[i - 1].price) / bars[i - 1].price * 100;
      if (r1 < 1.0) continue;
      const m = bars[i].min;
      const isE = m <= 600;
      const a = matchAlert(fr, m, 2, 1);   // 允许提前2分钟~滞后1分钟
      const hit = a !== null;
      sRushA++; if (hit) sHitA++;
      if (isE) { sRushE++; if (hit) sHitE++; }
      if (hit) { sDelay += Math.max(0, a - m); sDelayN++; }
      else if (missed.length < 3000) missed.push({ day8, code, name: stock.name, time: bars[i].time,
        r1: Math.round(r1 * 100) / 100, kind: isE ? 'early_rush' : 'rush',
        diag: metrics[m], fr: fr.slice(0, 8), sl: sl.slice(0, 8) });
    }
    // 真实事件：首次触板
    let sealedOnce = false;
    for (let i = 0; i < bars.length; i++) {
      if (bars[i].high < lp - 0.001) continue;
      if (sealedOnce) continue;
      sealedOnce = true;
      const m = bars[i].min;
      const a = matchAlert(sl, m, 3, 1);
      sSeal++;
      if (a !== null) sHitSeal++;
      else if (missed.length < 3000) missed.push({ day8, code, name: stock.name, time: bars[i].time,
        kind: 'seal', lp, high: bars[i].high, diag: metrics[m], fr: fr.slice(0, 8), sl: sl.slice(0, 8) });
    }
    G.days++;
  }
  G.stocks++;
  G.rushEarly += sRushE; G.hitEarly += sHitE;
  G.rushAll += sRushA; G.hitAll += sHitA;
  G.seal += sSeal; G.hitSeal += sHitSeal;
  G.delaySum += sDelay; G.delayN += sDelayN;
  G.alerts += alerts.length;
  perStock.push({ code, name: stock.name, days: chosen.length,
    rushEarly: sRushE, hitEarly: sHitE, rushAll: sRushA, hitAll: sHitA, seal: sSeal, hitSeal: sHitSeal });
  if (G.stocks % 20 === 0) console.log('进度', G.stocks, '/', pool.length, '耗时', ((Date.now() - tStart) / 1000).toFixed(1) + 's');
}
const out = {
  range: { stocks: G.stocks, days: G.days, elapsedSec: (Date.now() - tStart) / 1000 },
  summary: {
    earlyRush: G.rushEarly, earlyHit: G.hitEarly,
    earlyRecall: G.rushEarly ? +(G.hitEarly / G.rushEarly * 100).toFixed(2) : 0,
    allRush: G.rushAll, allHit: G.hitAll,
    allRecall: G.rushAll ? +(G.hitAll / G.rushAll * 100).toFixed(2) : 0,
    seal: G.seal, sealHit: G.hitSeal,
    sealRecall: G.seal ? +(G.hitSeal / G.seal * 100).toFixed(2) : 0,
    avgDelayMin: G.delayN ? +(G.delaySum / G.delayN).toFixed(2) : 0,
    alerts: G.alerts
  },
  missed, perStock
};
fs.writeFileSync(path.join(ROOT, 'data', 'tdx_3m_replay_result.json'), JSON.stringify(out, null, 1), 'utf8');
console.log('===== 通达信3个月全池回放 =====');
console.log(JSON.stringify(out.range));
console.log(JSON.stringify(out.summary));
console.log('漏报样本(前400)已写入 data/tdx_3m_replay_result.json');
