/* v42 专项回归：基于通达信3个月全池回放暴露的漏报根因自修复
 * 1) 消除 10:00 冷却悬崖（按上次告警时段决定快升冷却）
 * 2) 全天快升冷却收紧到5分钟，保住10:00~10:30二次上攻
 * 3) 开板→回封视为新触板，绕过30分钟冷却
 * 4) 早盘强脉冲(>=1.0%)不被缩量门槛(volBoost>=1.0)吞掉
 * 5) 数据源：跨日清空涨速窗口、按日预热分时、交易时段陈旧快照过滤
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } }
const ROOT = path.join(__dirname, '..');
const apiSrc = fs.readFileSync(path.join(ROOT, 'app', 'api.js'), 'utf8');
const engSrc = fs.readFileSync(path.join(ROOT, 'app', 'engine.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'app', 'config.js'), 'utf8');

function makeCtx(h, m, s) {
  let clock = new Date(2026, 11, 22, h, m, s || 0).getTime();
  const RealDate = Date;
  const sb = {
    console: { log() {}, warn() {}, error() {} },
    Date: class ClockDate extends RealDate {
      constructor(...a) { if (a.length === 0) super(clock); else super(...a); }
      static now() { return clock; }
    },
    Math, JSON, Object, Array, String, Number, Boolean, isFinite, parseFloat, parseInt,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    AbortController: class { constructor() { this.signal = {}; } abort() {} },
    encodeURIComponent, decodeURIComponent, Promise, RegExp, Error,
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: async () => ({ ok: false, status: 0, text: async () => '' })
  };
  sb.window = sb; sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(cfgSrc, sb);
  vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
  vm.runInContext(engSrc.replace(/return \{\s*\n\s*on, start, stop,/, 'return {\n    emitAlert, evalStock, quickEval, calcRise,\n    on, start, stop,') + '\nthis.__Engine = Engine;', sb);
  const E = sb.__Engine, API = sb.__API;
  E.state.running = true;
  E.state.rules = { fast_rise: true, sealed_limit: true, near_limit: true };
  E.state.ruleModes = { fast_rise: 'OR', sealed_limit: 'OR', near_limit: 'OR' };
  E.state.thresholds = Object.assign({}, E.state.thresholds, { cooldown: 30, earlyRiseTx: 0.5, earlyRise1: 0.8 });
  E.state.poolSource = 'custom';
  E.state.customPool = [{ code: '002366', name: '融发核电', secid: '0.002366', mkt: '0' }];
  E.state.alerts = [];
  return {
    E, API, at(hh, mm, ss) { clock = new RealDate(2026, 11, 22, hh, mm, ss || 0).getTime(); },
    fire(id, meta) {
      const ev = { stock: E.state.customPool[0], quote: { price: 5.2, chg: 4.0 }, ind: null, rise: null };
      E.emitAlert(ev, { id, label: id, level: 'warning', meta: meta || {} });
      return E.state.alerts.length;
    }
  };
}

console.log('\n[1] 消除10:00冷却悬崖');
{
  const c = makeCtx(9, 59, 0);
  c.fire('fast_rise', {});
  ok(c.E.state.alerts.length === 1, '09:59 早盘快升首报');
  c.at(10, 1, 0);
  c.fire('fast_rise', {});
  ok(c.E.state.alerts.length === 1, '10:01 距09:59不足3分钟，不刷屏');
  c.at(10, 3, 0);
  c.fire('fast_rise', {});
  ok(c.E.state.alerts.length === 2, '10:03 早盘3分钟冷却到期即补报（旧版被30分钟冷却吞掉）');
  c.at(10, 5, 0);
  c.fire('fast_rise', {});
  ok(c.E.state.alerts.length === 2, '10:05 非早盘5分钟冷却内不刷屏');
  c.at(10, 8, 30);
  c.fire('fast_rise', {});
  ok(c.E.state.alerts.length === 3, '10:08 非早盘5分钟冷却到期后可再报');
}

console.log('\n[2] 开板→回封新触板绕过30分钟冷却');
{
  const c = makeCtx(10, 5, 0);
  c.fire('sealed_limit', { freshSeal: true });
  ok(c.E.state.alerts.length === 1, '10:05 首次触板预警');
  c.at(10, 12, 0);
  c.fire('sealed_limit', { freshSeal: false });
  ok(c.E.state.alerts.length === 1, '同一板30分钟内重复评估不刷屏');
  c.at(10, 20, 0);
  c.fire('sealed_limit', { freshSeal: true });
  ok(c.E.state.alerts.length === 2, '开板后回封(freshSeal)独立预警');
}

console.log('\n[3] 早盘缩量强脉冲不被volBoost门槛吞掉');
{
  const c = makeCtx(9, 36, 0);
  const s = c.E.state.customPool[0];
  c.E.state.quotes = { '002366': { code: '002366', name: 'ST海王', price: 2.54, prevClose: 2.41,
    open: 2.42, chg: 5.39, speed: 0, volRatio: 1.0, amount: 1e7 } };
  c.E.state.minute = { '002366': [
    { time: '09:31', price: 2.42, cumVol: 1000 },
    { time: '09:32', price: 2.43, cumVol: 1100 },
    { time: '09:33', price: 2.43, cumVol: 1200 },
    { time: '09:34', price: 2.44, cumVol: 1300 },
    { time: '09:35', price: 2.49, cumVol: 1350 },
    { time: '09:36', price: 2.54, cumVol: 1400 }
  ] };
  const ev = c.E.evalStock(s);
  ok(ev && ev.rise && ev.rise.r1 >= 2.0 && ev.rise.volBoost < 1.0, '构造缩量强脉冲 r1=' + ev.rise.r1 + '% volBoost=' + ev.rise.volBoost);
  ok(ev && ev.cond && ev.cond.fast_rise.ok, 'fast_rise 命中（不再因缩量漏报）');
}

console.log('\n[4] 数据源：跨日窗口清空 + 按日预热 + 陈旧快照过滤');
{
  const c = makeCtx(14, 55, 0);
  const t1 = new Date(2026, 11, 21, 14, 55, 0).getTime();
  c.API.txSpeed('600571', 10.00, t1, 9.90);
  const t2 = new Date(2026, 11, 22, 9, 31, 0).getTime();
  const sp = c.API.txSpeed('600571', 10.00, t2, 10.00);
  ok(sp === 0, '跨日后昨日价格点不参与涨速计算');
  const t3 = new Date(2026, 11, 22, 9, 31, 10).getTime();
  const sp2 = c.API.txSpeed('600571', 10.10, t3, 10.00);
  ok(sp2 > 0, '当日开盘基线生效，10秒后产出涨速 ' + sp2);
  const api = fs.readFileSync(path.join(ROOT, 'app', 'api.js'), 'utf8');
  ok(/txWarmed\[code\] === dayKey/.test(api), 'warmTxHist 按交易日预热');
  ok(/isStaleQuote\(ts\)/.test(api) && /staleTicks/.test(api), '交易时段陈旧快照过滤与健康计数');
}

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
if (fail) process.exit(1);
