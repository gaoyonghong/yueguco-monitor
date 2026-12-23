/* 今日(12-23)全池快速拉升与涨停预警遗漏回放
 * 数据源：data/minute1_pool_YYYYMMDD.json（腾讯当日1分钟分时 + 实时行情 + 东财涨停池）
 * 驱动真实 api.js + engine.js，统计早盘/全天急拉、触板/涨停预警命中率与漏报归因。
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const DATE = process.argv[2] || '20261223';
const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'minute1_pool_' + DATE + '.json'), 'utf8'));
const apiSrc = fs.readFileSync(path.join(ROOT, 'app', 'api.js'), 'utf8');
const engSrc = fs.readFileSync(path.join(ROOT, 'app', 'engine.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'app', 'config.js'), 'utf8');
const cfg = vm.runInNewContext(cfgSrc.replace(/const (POOL|CONFIG)\s*=/g, 'var $1 =') + '\n({POOL,CONFIG})', {});
const POOL = cfg.POOL;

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
  vm.runInContext(engSrc.replace(/return \{\s*\n\s*on, start, stop,/,
    'return {\n    emitAlert, evalStock, quickEval, calcRise,\n    on, start, stop,') + '\nthis.__Engine = Engine;', sb);
  return { sb, API: sb.__API, E: sb.__Engine, setClock(v) { clock = v; } };
}
function limitPrice(code, prev, name) {
  let rate = /^(30|688)/.test(code) ? 0.20 : 0.10;
  if (/ST/i.test(name || '')) rate = 0.05;
  return Math.round(prev * (1 + rate) * 100) / 100;
}
function minOf(t) { return parseInt(t.slice(0, 2), 10) * 60 + parseInt(t.slice(3, 5), 10); }
function dayTs(day8, min) {
  return new Date(+day8.slice(0, 4), +day8.slice(4, 6) - 1, +day8.slice(6, 8), 0, 0, 0).getTime() + min * 60000;
}
function fmtFbt(v) {
  const n = Number(v || 0);
  if (n <= 0) return '';
  const s = String(n).padStart(6, '0');
  return s.slice(0, 2) + ':' + s.slice(2, 4) + ':' + s.slice(4, 6);
}

const ztMap = {};
(Array.isArray(DATA.zt) ? DATA.zt : []).forEach(z => { if (z && z.code) ztMap[z.code] = z; });

const ctx = makeSandbox(dayTs(DATE, 570));
const E = ctx.E, API = ctx.API;
E.state.running = true;
E.state.rules = { fast_rise: true, sealed_limit: true, near_limit: true };
E.state.ruleModes = { fast_rise: 'OR', sealed_limit: 'OR', near_limit: 'OR' };
E.state.thresholds = Object.assign({}, E.state.thresholds, {
  cooldown: 30, earlyRiseTx: 0.5, earlyRise1: 0.8, sealRiskFilterBuy: 0
});
E.state.poolSource = 'custom';
E.state.customPool = POOL;

let alerts = [];
E.on('alert', a => alerts.push(a));

const missed = [], ztCheck = [];
let G = { stocks: 0, rushEarly: 0, hitEarly: 0, rushAll: 0, hitAll: 0,
          seal: 0, hitSeal: 0, delaySum: 0, delayN: 0, alerts: 0 };

for (const stock of POOL) {
  const code = stock.code;
  const rows = DATA.data[code] || [];
  const q = DATA.quotes[code] || {};
  const prev = q.prevClose || 0;
  if (!rows.length || !(prev > 0)) continue;
  G.stocks++;
  const open = q.open || rows[0].price;
  const lp = limitPrice(code, prev, stock.name);
  E.state.alertKeys = {}; E.state.alertEarlyKeys = {}; E.state.sealArmed = {};
  E.state.riskLocked = {}; E.state.sealRiskState = {}; E.state.minute = {};
  E.state.quotes = {}; E.state.alerts = [];
  const dayAlerts = [];
  alerts = [];
  const metrics = {};
  let peakSoFar = 0;

  for (let i = 0; i < rows.length; i++) {
    const b = rows[i];
    const min = minOf(b.time);
    const barPts = rows.slice(0, i + 1);
    const p0 = i > 0 ? rows[i - 1].price : open;
    const early = min >= 570 && min <= 600;
    const ticks = early ? [0, 10, 20, 30, 40, 50] : [50];
    if (b.price >= lp - 0.001 && ticks.indexOf(45) < 0) ticks.push(45);
    let mm = null;
    for (const sec of ticks) {
      const ratio = early ? (sec + 10) / 60 : 1;
      const p = (sec === 45 && b.price >= lp - 0.001) ? lp
        : (min === 570 && sec === 0 ? open : Math.round((p0 + (b.price - p0) * ratio) * 100) / 100);
      const ts = dayTs(DATE, min) + sec * 1000;
      ctx.setClock(ts);
      const speed = API.txSpeed(code, p, ts, open);
      const quote = {
        code, name: stock.name, price: p, prevClose: prev, open,
        chg: Math.round((p - prev) / prev * 10000) / 100,
        high: Math.max(peakSoFar, p), low: p,
        volRatio: 2.0, amount: b.cumAmt, speed
      };
      E.state.quotes = { [code]: quote };
      E.state.minute = { [code]: barPts };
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
        if (['fast_rise', 'sealed_limit', 'near_limit'].indexOf(h.id) >= 0) E.emitAlert(ev, h);
      });
    }
    peakSoFar = Math.max(peakSoFar, b.price);
    metrics[min] = mm;
  }

  const fr = alerts.filter(a => a.type === 'fast_rise').map(a => minOf(a.time)).sort((a, b) => a - b);
  const sl = alerts.filter(a => a.type === 'sealed_limit' || a.type === 'near_limit')
    .map(a => minOf(a.time)).sort((a, b) => a - b);
  function matchAlert(list, m, ahead, lag) {
    for (const a of list) if (a >= m - ahead && a <= m + lag) return a;
    return null;
  }
  for (let i = 1; i < rows.length; i++) {
    const r1 = (rows[i].price - rows[i - 1].price) / rows[i - 1].price * 100;
    if (r1 < 1.0) continue;
    const m = minOf(rows[i].time);
    const isE = m <= 600;
    const a = matchAlert(fr, m, 2, 1);
    G.rushAll++; if (a !== null) G.hitAll++;
    if (isE) { G.rushEarly++; if (a !== null) G.hitEarly++; }
    if (a !== null) { G.delaySum += Math.max(0, a - m); G.delayN++; }
    else if (missed.length < 1000) missed.push({ code, name: stock.name, time: rows[i].time,
      r1: Math.round(r1 * 100) / 100, kind: isE ? 'early_rush' : 'rush', diag: metrics[m],
      fr: fr.slice(0, 8), sl: sl.slice(0, 8) });
  }
  // 触板事件1：分钟价触及涨停
  let firstTouch = null;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].price >= lp - 0.001) { firstTouch = minOf(rows[i].time); break; }
  }
  if (firstTouch !== null) {
    G.seal++;
    const a = matchAlert(sl, firstTouch, 3, 1);
    if (a !== null) G.hitSeal++;
    else if (missed.length < 1000) missed.push({ code, name: stock.name,
      time: rows[rows.findIndex(r => minOf(r.time) === firstTouch)].time,
      kind: 'seal', lp, diag: metrics[firstTouch], fr: fr.slice(0, 8), sl: sl.slice(0, 8) });
  }
  // 涨停池权威对照：池内个股首封时刻
  const z = ztMap[code];
  if (z) {
    const fbt = fmtFbt(z.fbt);
    const m = fbt ? minOf(fbt.slice(0, 5)) : firstTouch;
    const a = m != null ? matchAlert(sl, m, 3, 2) : null;
    ztCheck.push({ code, name: z.name || stock.name, fbt, lbc: z.lbc, zbc: z.zbc,
      price: q.price, chg: q.chg, lp, firstTouch: firstTouch != null ? firstTouch : null,
      alert: a, alertTime: a != null ? String(Math.floor(a / 60)).padStart(2, '0') + ':' + String(a % 60).padStart(2, '0') : null,
      delayMin: a != null && m != null ? a - m : null,
      fr: fr.slice(0, 6), sl: sl.slice(0, 6) });
  }
  G.alerts += alerts.length;
}

const out = {
  date: DATE, fetchedAt: DATA.fetched_at, fetchElapsed: DATA.elapsed,
  sourceHealth: { txQuotes: Object.keys(DATA.quotes).length, txMinute: Object.keys(DATA.data).length,
    minuteErrors: Object.keys(DATA.errors || {}).length, ztPool: Array.isArray(DATA.zt) ? DATA.zt.length : 0 },
  summary: {
    stocks: G.stocks,
    earlyRush: G.rushEarly, earlyHit: G.hitEarly,
    earlyRecall: G.rushEarly ? +(G.hitEarly / G.rushEarly * 100).toFixed(2) : 0,
    allRush: G.rushAll, allHit: G.hitAll,
    allRecall: G.rushAll ? +(G.hitAll / G.rushAll * 100).toFixed(2) : 0,
    seal: G.seal, sealHit: G.hitSeal,
    sealRecall: G.seal ? +(G.hitSeal / G.seal * 100).toFixed(2) : 0,
    avgDelayMin: G.delayN ? +(G.delaySum / G.delayN).toFixed(2) : 0,
    alerts: G.alerts
  },
  ztCheck, missed
};
fs.writeFileSync(path.join(ROOT, 'data', 'today_replay_' + DATE + '.json'), JSON.stringify(out, null, 1), 'utf8');
console.log('===== ' + DATE + ' 全池预警回放 =====');
console.log('数据源:', JSON.stringify(out.sourceHealth));
console.log('汇总:', JSON.stringify(out.summary));
console.log('涨停池命中股数:', ztCheck.length, '其中未报触板:', ztCheck.filter(z => z.alert === null).length);
console.log('漏报明细:', missed.length, '已写入 data/today_replay_' + DATE + '.json');
