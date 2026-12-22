/* v41 真实1分钟数据回放：验证早盘半小时急速拉升召回率与首报延迟
 * 用 12-21 / 12-22 共7只全量1分钟数据，插值成5秒级tick，
 * 驱动真实 api.js(txSpeed) + engine.js(evalStock/emitAlert)。
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const apiSrc = fs.readFileSync(path.join(ROOT, 'app', 'api.js'), 'utf8');
const engSrc = fs.readFileSync(path.join(ROOT, 'app', 'engine.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'app', 'config.js'), 'utf8');
const NET = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'daily_network.json'), 'utf8'));
const FILES = [['minute1_20261221.json', '20261221'], ['minute1_20261222.json', '20261222']];

function prevClose(code, day8) {
  const bars = NET[code] || [];
  const prior = bars.filter(b => String(b.date).slice(0, 8) < day8);
  return prior.length ? Number(prior[prior.length - 1].close) : 0;
}
function limitPrice(code, prev) {
  const rate = (/^(30|688)/.test(code)) ? 0.20 : 0.10;
  return Math.round(prev * (1 + rate) * 100) / 100;
}
function mins(t) { return parseInt(t.slice(0, 2), 10) * 60 + parseInt(t.slice(3, 5), 10); }

const results = [];
for (const [fn, day8] of FILES) {
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', fn), 'utf8'));
  for (const [code, srcs] of Object.entries(d.data)) {
    const pts = (srcs.tx || srcs.ths || srcs.east || []).filter(p => p.time >= '09:30' && p.time <= '10:00');
    const prev = prevClose(code, day8);
    if (!prev || pts.length < 25) continue;
    const lp = limitPrice(code, prev);
    const open = pts[0].price > 0 ? pts[0].price : prev;

    // 可控时钟沙箱
    let clock = new Date(2026, 11, 22, 9, 30, 0).getTime();
    const RealDate = Date;
    class ClockDate extends RealDate {
      constructor(...a) { if (a.length === 0) super(clock); else super(...a); }
      static now() { return clock; }
    }
    const store = {};
    const sb = {
      console, Date: ClockDate, Math, JSON, Object, Array, String, Number, Boolean,
      isFinite, parseFloat, parseInt, setTimeout: () => 0, clearTimeout: () => {},
      setInterval: () => 0, clearInterval: () => {}, encodeURIComponent, Promise, RegExp, Error,
      localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = String(v); } },
      fetch: async () => ({ ok: false, status: 0, text: async () => '' })
    };
    sb.window = sb; sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(cfgSrc, sb);
    vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
    vm.runInContext(engSrc.replace(/return \{\s*\n\s*on, start, stop,/, 'return {\n    emitAlert, evalStock,\n    on, start, stop,') + '\nthis.__Engine = Engine;', sb);
    const API = sb.__API, E = sb.__Engine;
    E.state.running = true;
    E.state.rules = { fast_rise: true };
    E.state.ruleModes = { fast_rise: 'OR' };
    E.state.thresholds = Object.assign({}, E.state.thresholds, { cooldown: 30, earlyRiseTx: 0.5, earlyRise1: 0.8 });
    E.state.alertKeys = {}; E.state.alerts = [];
    E.state.poolSource = 'custom';
    E.state.customPool = [{ code, name: code, secid: (code[0] === '6' ? '1.' : '0.') + code, mkt: code[0] === '6' ? '1' : '0' }];
    const alerts = [];
    E.on('alert', a => alerts.push(a));

    // 逐分钟展开成5秒tick，用真实 txSpeed 产生 q.speed
    const baseDay = new RealDate(2026, 11, 22, 9, 30, 0).getTime();
    let lastMinIdx = -1;
    for (let i = 0; i < pts.length; i++) {
      const t = pts[i].time;
      const m0 = mins(t);
      const p = pts[i].price;
      for (let sec = 0; sec < 60; sec += 5) {
        const ts = baseDay + (m0 - 570) * 60000 + sec * 1000;
        clock = ts;
        const speed = API.txSpeed(code, p, ts, open);
        const q = {
          code, name: code, price: p, prevClose: prev, open,
          chg: (p - prev) / prev * 100, speed, volRatio: 2.0, amount: pts[i].cumAmt
        };
        E.state.quotes = { [code]: q };
        E.state.minute = { [code]: pts.slice(0, i + 1) };
        E.state.sealRiskState = {};
        const ev = E.evalStock(E.state.customPool[0]);
        if (ev) ev.hits.filter(h => h.id === 'fast_rise').forEach(h => E.emitAlert(ev, h));
      }
    }
    // 真实1分钟急拉事件列表（与诊断脚本同口径）
    const rush = [];
    for (let i = 1; i < pts.length; i++) {
      const r1 = (pts[i].price - pts[i - 1].price) / pts[i - 1].price * 100;
      if (r1 >= 1.0) rush.push({ time: pts[i].time, r1: Number(r1.toFixed(2)) });
    }
    const firstAlert = alerts.length ? alerts[0].time : null;
    let hit = 0, early = 0, earlyHit = 0, delay = 0;
    for (const ev of rush) {
      const isE = ev.time <= '09:35';
      if (isE) early++;
      if (firstAlert && firstAlert.slice(0, 5) <= ev.time) {
        hit++;
        if (isE) earlyHit++;
        delay += mins(ev.time) - mins(firstAlert);
      }
    }
    results.push({ day8, code, rush: rush.length, hit, early, earlyHit, firstAlert,
                   earlyRush: rush.filter(e => e.time <= '09:35').map(e => e.time + '(+' + e.r1 + '%)'),
                   avgDelay: hit ? Number((delay / hit).toFixed(2)) : 0 });
  }
}
console.log('===== v41 真实1分钟回放：早盘半小时急速拉升 =====');
let T = 0, H = 0, E = 0, EH = 0;
for (const r of results) {
  T += r.rush; H += r.hit; E += r.early; EH += r.earlyHit;
  console.log(r.day8 + ' ' + r.code + ' | 急拉 ' + r.rush + '次 | 命中 ' + r.hit +
    ' | 首报 ' + (r.firstAlert || '无') + ' | 09:30-09:35 命中 ' + r.earlyHit + '/' + r.early +
    (r.earlyHit < r.early ? ' 漏:' + r.earlyRush.join(',') : ''));
}
console.log('\n汇总：真实急拉 ' + T + ' 次 | v41命中 ' + H + ' (' + (H / T * 100).toFixed(1) + '%)' +
  ' | 09:30-09:35 命中 ' + EH + '/' + E + ' (' + (EH / E * 100).toFixed(1) + '%)' +
  ' | v40基线 12/21 (57.1%), 09:30-09:35 1/8 (12.5%)');
fs.writeFileSync(path.join(ROOT, 'data', 'early_rush_v41_replay.json'), JSON.stringify(results, null, 1), 'utf8');
