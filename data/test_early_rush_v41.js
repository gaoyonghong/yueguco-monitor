/* v41 专项回归：早盘半小时异动急速拉升不漏报
 * 1) 腾讯三端点热备 + 新浪备源（自算涨速）+ 东财兜底
 * 2) 早盘8~20秒短窗涨速 + 今开基线，首帧3秒出信号
 * 3) calcRise 支持2~5根短分时（前5分钟不再失明）
 * 4) quickEval 纳入 fast_rise，不依赖分时/板块慢请求
 * 5) 早盘快升冷却3分钟、候选/分时上限放宽、1秒调度
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } }
const ROOT = path.join(__dirname, '..');
const apiSrc = fs.readFileSync(path.join(ROOT, 'app', 'api.js'), 'utf8');
const engSrc = fs.readFileSync(path.join(ROOT, 'app', 'engine.js'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(ROOT, 'app', 'config.js'), 'utf8');

function makeSandbox(netHandler, earlyClock) {
  const RealDate = Date;
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0 && earlyClock) super(2026, 11, 22, earlyClock[0], earlyClock[1], earlyClock[2]);
      else super(...args);
    }
    static now() { return earlyClock ? new RealDate(2026, 11, 22, earlyClock[0], earlyClock[1], earlyClock[2]).getTime() : RealDate.now(); }
  }
  const sb = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    Date: earlyClock ? MockDate : RealDate,
    Math, JSON, Object, Array, String, Number, Boolean, isFinite, parseFloat, parseInt,
    AbortController: class { constructor() { this.signal = {}; } abort() {} },
    encodeURIComponent, decodeURIComponent, Promise, RegExp, Error,
    localStorage: { getItem: () => null, setItem: () => {} },
    CONFIG: { storageKey: 'k' },
    fetch: async (url) => {
      const text = netHandler(String(url));
      return { ok: true, status: 200, text: async () => text };
    }
  };
  sb.window = sb; sb.globalThis = sb;
  vm.createContext(sb);
  return sb;
}
function txLine(price, hhmmss, code, mkt, open) {
  const p = new Array(50).fill('0');
  p[0] = '51'; p[1] = '测试股'; p[2] = code; p[3] = String(price);
  p[4] = '4.97'; p[5] = String(open || 4.94);
  p[30] = hhmmss; p[31] = '0.00'; p[32] = '10.06'; p[33] = '5.47';
  p[34] = '4.85'; p[36] = '100'; p[37] = '50'; p[38] = '1.0'; p[49] = '2.91';
  return 'v_' + (mkt === '1' ? 'sh' : 'sz') + code + '="' + p.join('~') + '";';
}
function sinaLine(price) {
  const p = new Array(33).fill('0');
  p[0] = '融发核电'; p[1] = '4.94'; p[2] = '4.97'; p[3] = String(price);
  p[4] = '5.47'; p[5] = '4.85'; p[8] = '106571300'; p[9] = '573054593';
  p[30] = '2026-12-22'; p[31] = '09:31:08';
  return 'var hq_str_sz002366="' + p.join(',') + '";';
}

console.log('\n[1] 早盘短窗涨速 + 今开基线：首帧3秒出信号');
{
  const times = ['20261222093000', '20261222093003', '20261222093008', '20261222093015'];
  const prices = [4.94, 4.94, 5.02, 5.12]; // 今开4.94，09:30:08急拉
  let i = -1;
  const sb = makeSandbox(url => {
    if (url.indexOf('qt.gtimg.cn') >= 0) return txLine(prices[++i], times[i] || times[times.length - 1], '002366', '0', 4.94);
    return '';
  }, [9, 31, 0]);
  vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
  const API = sb.__API;
  (async () => {
    const speeds = [];
    for (let k = 0; k < prices.length; k++) {
      const q = await API.fetchQuotes(['0.002366']);
      speeds.push(q['002366'].speed);
    }
    console.log('    speed序列:', speeds.join(', '));
    ok(API.isEarlySession() === true, '早盘判定生效');
    ok(speeds[0] === 0, '09:30:00 首帧无历史速度=0（不误报噪声）');
    ok(speeds[2] >= 0.5, '今开基线+短窗使09:30:08急拉立即产出涨速≥0.5');
    ok(speeds[3] >= 0.5, '09:30:15 持续急拉涨速保持');
    ok(speeds.every(s => typeof s === 'number' && isFinite(s)), '涨速均为有限数值');
    step2();
  })().catch(e => { fail++; console.log('  ✗ ' + e.message); step2(); });
}

function step2() {
  console.log('\n[2] 腾讯三端点热备 + 新浪备源（自算涨速）');
  const urls = [];
  const sb = makeSandbox(url => {
    urls.push(url);
    if (url.indexOf('hq.sinajs.cn') >= 0) return sinaLine(5.12);
    return ''; // 腾讯三个端点全挂
  }, [9, 31, 0]);
  vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
  const API = sb.__API;
  API.fetchQuotes(['0.002366']).then(q => {
    const txTries = urls.filter(u => u.indexOf('gtimg.cn') >= 0).length;
    ok(txTries === 3, '腾讯三端点依次尝试后切换: ' + txTries);
    ok(!!q['002366'] && q['002366'].price === 5.12, '新浪备源成功返回行情');
    ok(API.quoteSourceHealth().primary === 'sina' && API.quoteSourceHealth().speedSource === 'sina_calc', '新浪源自算涨速标注正确');
    ok(typeof q['002366'].speed === 'number' && isFinite(q['002366'].speed), '新浪源自带有限涨速');
    step3();
  }).catch(e => { fail++; console.log('  ✗ ' + e.message); step3(); });
}
function step3() {
  console.log('\n[3] 腾讯主端点失败自动切备端点');
  const urls = [];
  const sb = makeSandbox(url => {
    urls.push(url);
    if (url.indexOf('https://qt.gtimg.cn/q=') >= 0) return txLine(5.12, '20261222093108', '002366', '0', 4.94);
    return '';
  }, [9, 31, 0]);
  vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
  sb.__API.fetchQuotes(['0.002366']).then(q => {
    console.log('    请求序列:', urls.map(u => u.slice(0, 48)).join(' | '));
    ok(urls.length >= 2 && urls[1].indexOf('https://qt.gtimg.cn/q=') >= 0, '主端点失败后切到腾讯HTTPS备端点');
    ok(q['002366'].price === 5.12, '备端点行情解析正确');
    step4();
  }).catch(e => { fail++; console.log('  ✗ ' + e.message); step4(); });
}
function step4() {
  console.log('\n[4] calcRise 短分时(2~5根) + 早盘快通道 quickEval');
  ok(/function calcRise\(points\)[\s\S]{0,120}points\.length < 2/.test(engSrc), 'calcRise 门槛降为2根bar');
  ok(/const ids = \{ sealed_limit: 1, near_limit: 1, fast_rise: 1 \}/.test(engSrc), 'quickEval 纳入 fast_rise');
  ok(/if \(isEarlySession\(\)\) \{[\s\S]{0,400}earlySpeedThr/.test(engSrc), 'evalStock 早盘快通道用即时涨速');
  // 动态：在早盘用真实引擎加载，仅给行情快照(q.speed)，不给任何分时，quickEval 必须触发 fast_rise
  const store = {};
  const sb = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, isFinite, parseFloat, parseInt,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    encodeURIComponent, Promise, RegExp, Error,
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = String(v); } },
    fetch: async () => ({ ok: false, status: 0, text: async () => '' })
  };
  sb.window = sb; sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(cfgSrc, sb);
  vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
  let src = engSrc.replace(/return \{\s*\n\s*on, start, stop,/, 'return {\n    calcRise, quickEval, emitAlert, isEarlySession,\n    on, start, stop,');
  vm.runInContext(src + '\nthis.__Engine = Engine;', sb);
  const E = sb.__Engine;
  // 模拟早盘时间：Engine.isEarlySession 直接依赖当前系统时间，用 mock Date 重载沙箱时钟
  class EarlyDate extends Date {
    constructor(...a) { if (a.length === 0) super(2026, 11, 22, 9, 34, 10); else super(...a); }
    static now() { return new Date(2026, 11, 22, 9, 34, 10).getTime(); }
  }
  sb.Date = EarlyDate;
  ok(E.isEarlySession() === true, '引擎早盘时钟判定生效');
  const r2 = E.calcRise([{ price: 10, cumVol: 100 }, { price: 10.12, cumVol: 300 }]);
  ok(r2 && r2.r1 === 1.2, '2根短分时即可算1分钟涨幅: ' + (r2 && r2.r1));
  E.state.running = true;
  E.state.rules = { fast_rise: true };
  E.state.ruleModes = { fast_rise: 'OR' };
  E.state.thresholds = { cooldown: 30, earlyRiseTx: 0.5, earlyRise1: 0.8, riseTx: 0.5, rise1: 1.0, nearLimit: 1.0 };
  E.state.quotes = { '002366': { code: '002366', name: '融发核电', price: 5.12, prevClose: 4.97, chg: 3.02, speed: 1.8, volRatio: 2.0, amount: 1e7 } };
  E.state.minute = {};  // 完全没有分时数据（开盘前5分钟最恶劣场景）
  E.state.alertKeys = {}; E.state.alerts = [];
  E.state.poolSource = 'custom';
  E.state.customPool = [{ code: '002366', name: '融发核电', secid: '0.002366', mkt: '0' }];
  const n = E.quickEval();
  ok(n >= 1 && E.state.alerts.some(a => a.code === '002366' && a.type === 'fast_rise'),
    '无分时数据下早盘快评立即触发急速拉升预警');
  // 早盘冷却压缩到3分钟：1.8分钟后同类型不再重复，3.1分钟后允许再报
  const key = '002366_fast_rise';
  E.state.alertKeys[key] = sb.Date.now() - 1000 * 60 * 1.8;
  E.state.alerts = [];
  E.quickEval();
  ok(!E.state.alerts.some(a => a.type === 'fast_rise'), '早盘1.8分钟内同类快升不刷屏');
  E.state.alertKeys[key] = sb.Date.now() - 1000 * 60 * 3.1;
  E.quickEval();
  ok(E.state.alerts.some(a => a.type === 'fast_rise'), '早盘3分钟后新一轮急拉可再次预警');
  step5();
}
function step5() {
  console.log('\n[5] 早盘调度/候选/分时上限放宽与配置');
  ok(/const earlyBase = isEarlySession\(\) \? 1000 : base/.test(engSrc), '早盘调度强制1秒');
  ok(/const cap = early \? 40 : 24/.test(engSrc), '早盘分时加载上限40只');
  ok(/const chgGate = early \? 0\.3 : 0\.8/.test(engSrc), '早盘候选涨幅门槛放宽到0.3%');
  ok(/earlyRiseTx: 0\.5/.test(cfgSrc) && /earlyRise1: 0\.8/.test(cfgSrc), '配置含早盘专用阈值');
  console.log('\n===== v41 结果: ' + pass + ' 通过 / ' + fail + ' 失败 =====');
  process.exit(fail ? 1 : 0);
}
