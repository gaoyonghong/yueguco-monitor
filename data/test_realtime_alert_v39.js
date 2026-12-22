/* v39 回归：12-22 两首板无预警根因修复
 * 1) 腾讯主源滑动窗口自算 speed（东财限流时候选/急拉通道不失效）
 * 2) 腾讯异常回退东财
 * 3) loadQuotes 失败不清空快照、quickEval 每轮执行
 * 4) 12-22 真实引擎回放：两首板+七一二应产出 7 类预警
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } }
const ROOT = path.join(__dirname, '..');
const apiSrc = fs.readFileSync(path.join(ROOT, 'app', 'api.js'), 'utf8');
const engSrc = fs.readFileSync(path.join(ROOT, 'app', 'engine.js'), 'utf8');

function makeSandbox(netHandler) {
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Object, Array, String, Number, Boolean, isFinite, parseFloat, parseInt,
    AbortController: class { constructor() { this.signal = {}; } abort() {} },
    encodeURIComponent, Promise, RegExp, Error,
    localStorage: { getItem: () => null, setItem: () => {} },
    CONFIG: { storageKey: 'k' },
    fetch: async (url) => {
      const text = netHandler(url);
      return { ok: true, status: 200, text: async () => text };
    }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return sandbox;
}

function txLine(price, hhmmss) {
  const p = new Array(40).fill('0');
  p[0] = '51'; p[1] = '融发核电'; p[2] = '002366'; p[3] = String(price);
  p[4] = '4.97'; p[5] = '4.94'; p[6] = '100';
  p[30] = hhmmss; p[31] = '0.00'; p[32] = '10.06'; p[33] = '5.47';
  p[34] = '4.85'; p[36] = '100'; p[37] = '50'; p[38] = '1.0'; p[49] = '2.91';
  return 'v_sz002366="' + p.join('~') + '";';
}

console.log('\n[1] 腾讯滑动窗口自算 speed（模拟融发核电水下急拉）');
{
  const times = ['20261222102500', '20261222102530', '20261222102600', '20261222102630', '20261222102700'];
  const prices = [4.88, 4.88, 4.93, 4.98, 5.28]; // 10:26 起拉，10:27 暴涨
  let idx = -1;
  const sb = makeSandbox(url => {
    if (url.indexOf('qt.gtimg.cn') >= 0) return txLine(prices[++idx], times[idx]);
    return '';
  });
  vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
  const API = sb.__API;
  (async () => {
    const speeds = [];
    for (let i = 0; i < prices.length; i++) {
      const q = await API.fetchQuotes(['0.002366']);
      speeds.push(q['002366'].speed);
    }
    console.log('    speed序列:', speeds.join(', '));
    ok(speeds[0] === 0, '首帧无历史时 speed=0（安全初始化）');
    ok(speeds[speeds.length - 1] >= 0.5, '急拉后 speed 达到候选门槛(>=0.5)，speedOK 通道恢复');
    ok(speeds.every(s => typeof s === 'number' && isFinite(s)), 'speed 始终为有限数值');
    summary2();
  })().catch(e => { fail++; console.log('  ✗ 异常: ' + e.message); summary2(); });
}

function summary2() {
  console.log('\n[2] 腾讯异常回退东财');
  {
    const sb = makeSandbox(url => {
      if (url.indexOf('qt.gtimg.cn') >= 0) throw new Error('simulated tx down');
      if (url.indexOf('eastmoney.com') >= 0) {
        return JSON.stringify({ data: { diff: [{ f12: '002366', f14: '融发核电', f2: 5.47, f3: 10.06,
          f18: 4.97, f22: 1.5, f10: 2.9, f15: 5.47, f16: 4.85, f17: 4.94, f5: 100, f6: 500 }] } });
      }
      return '';
    });
    vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
    sb.__API.fetchQuotes(['0.002366']).then(q => {
      ok(!!q['002366'] && q['002366'].price === 5.47, '腾讯失败时东财兜底成功');
      ok(q['002366'].speed === 1.5, '东财 f22 涨速保留');
      summary3();
    }).catch(e => { fail++; console.log('  ✗ ' + e.message); summary3(); });
  }
}

function summary3() {
  console.log('\n[3] loadQuotes 容错 + quickEval 不绑定 needQuote（静态+动态）');
  {
    ok(/catch \(e\)[\s\S]{0,220}沿用上次快照/.test(engSrc), 'loadQuotes 失败时保留上次快照');
    ok(/if \(quoteOK !== false\) S\.stats\.quoteFails = 0/.test(engSrc), '失败时保留退避计数');
    ok(/if \(S\.running\) quickEval\(\)/.test(engSrc), 'quickEval 每轮执行，不被行情节流跳过');
    // 动态：引擎加载后即使 API.fetchQuotes 抛错，Engine.tick 不抛异常且保留旧快照
    const sb = makeSandbox(() => '');
    sb.Engine = undefined;
    let src = engSrc;
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', 'config.js'), 'utf8'), sb);
    vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
    sb.__API.fetchQuotes = async () => { throw new Error('all sources down'); };
    vm.runInContext(src + '\nthis.__Engine = Engine;', sb);
    const Engine = sb.__Engine;
    Engine.state.running = true;
    Engine.state.quotes = { '002366': { code: '002366', name: '融发核电', price: 5.47, prevClose: 4.97, chg: 10.06 } };
    Engine.state.rules = { sealed_limit: true };
    Engine.state.thresholds = { cooldown: 30, nearLimit: 1.0 };
    Engine.state.alertKeys = {};
    Engine.state.alerts = [];
    Engine.state.lastQuoteLoad = 0;
    Engine.state.pollInterval = 3000;
    Engine.state.minuteInterval = 1000;
    Engine.tick().then(() => {
      ok(Engine.state.quotes['002366'].price === 5.47, 'tick 全源失败后仍保留上次行情快照');
      const hasSeal = Engine.state.alerts.some(a => a.code === '002366' && a.type === 'sealed_limit');
      ok(hasSeal, '全源失败轮次仍能由 quickEval 触发封板预警');
      summary4();
    }).catch(e => { fail++; console.log('  ✗ tick 抛异常: ' + e.message); summary4(); });
  }
}

function summary4() {
  console.log('\n[4] 12-22 真实引擎回放：两首板+七一二本应触发 7 类预警');
  {
    const r = require('child_process').execSync('node "' + path.join(ROOT, 'data', 'engine_replay_1222.js') + '"', { encoding: 'utf8' });
    const lines = r.trim().split('\n').filter(l => /\d{2}:\d{2} \d{6} /.test(l));
    const ok002366 = lines.filter(l => l.includes('002366')).length;
    const ok603719 = lines.filter(l => l.includes('603719')).length;
    ok(ok002366 >= 2, '融发核电本应触发急拉+封板 (' + ok002366 + '条)');
    ok(ok603719 >= 2, '良品铺子本应触发急拉+封板 (' + ok603719 + '条)');
    ok(lines.length === 7, '三只票合计 7 类预警，与回放一致');
    finish();
  }
}

function finish() {
  console.log('\n===== v39 结果: ' + pass + ' 通过 / ' + fail + ' 失败 =====');
  process.exit(fail ? 1 : 0);
}
