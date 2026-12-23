/* v44 专项：日线缺 T+1 当日K时，仍用当日分时首价+买入日收盘回放峰值回落止盈 */
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name); }
}
function makeCtx(opts) {
  opts = opts || {};
  const store = {};
  const localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  store['ygc_daily_firstboard_v1'] = JSON.stringify({
    '20261222': { date: '20261222', items: [
      { rank: 1, code: '002366', name: '融发核电', firstTime: '09:30:00', buy: 5.47,
        sell: opts.preSell ? 5.45 : null, ret: opts.preSell ? -0.37 : null,
        status: opts.preSell ? '已结算' : '待次日', exitMode: opts.preSell ? '竞价卖' : undefined },
      { rank: 2, code: '603719', name: '良品铺子', firstTime: '09:35:00', buy: 10.13,
        sell: opts.preSell ? 10.69 : null, ret: opts.preSell ? 5.53 : null,
        status: opts.preSell ? '已结算' : '待次日', exitMode: opts.preSell ? '竞价卖' : undefined }
    ] }
  });
  const minute = {
    '002366': [['09:30', 5.45], ['09:31', 5.55], ['09:32', 5.59], ['09:33', 5.60], ['09:34', 5.54], ['09:35', 5.50]],
    '603719': [['09:30', 10.69], ['09:31', 10.88], ['09:32', 11.14], ['09:33', 11.14], ['09:34', 11.14], ['09:35', 10.91]]
  };
  // 关键：同花顺日线只到 20261222，缺当日 20261223 K 线（真实 12-23 20:31 状态）
  const daily = code => ({
    '002366': [
      { date: '20261221', open: 4.97, close: 4.97, high: 5.02, low: 4.90 },
      { date: '20261222', open: 4.94, close: 5.47, high: 5.47, low: 4.85 }
    ],
    '603719': [
      { date: '20261221', open: 9.01, close: 9.21, high: 9.21, low: 8.92 },
      { date: '20261222', open: 9.21, close: 10.13, high: 10.13, low: 9.21 }
    ]
  }[code] || []);
  const sb = { localStorage, console, Math, Date, CONFIG: null, API: null, window: {}, Notify: { send() {} } };
  sb.window = sb;
  vm.createContext(sb);
  for (const f of ['config.js', 'logger.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', f), 'utf8'), sb);
  const API = {
    today8: () => '20261223',
    fetchDailyOpen: async code => daily(code),
    fetchMinute: async code => (minute[code] || []).map(([time, price]) => ({ time, price }))
  };
  sb.API = API;
  for (const f of ['record.js', 'sellmonitor.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'app', f), 'utf8'), sb);
  ['CONFIG', 'LOG', 'Record', 'SellMonitor'].forEach(k => { sb[k] = vm.runInContext(k, sb); });
  return { sb, API, Record: sb.Record };
}

(async () => {
  console.log('[1] 日线缺 T+1 根：首次结算仍回放峰值回落止盈');
  let c = makeCtx();
  let r = await c.Record.fillReturns();
  let items = c.Record.load()['20261222'].items;
  ok(r.filled === 2, '结算 2 笔');
  ok(items[0].sell === 5.54 && items[0].ret === 1.28 && items[0].exitSig === 'trail_low', '融发核电 5.54 / +1.28% 低开回落止盈');
  ok(items[1].sell === 10.91 && items[1].ret === 7.7 && items[1].exitSig === 'trail_stop', '良品铺子 10.91 / +7.70% 平开回落止盈（不再是 5.53%）');
  ok(items[1].exitMode.indexOf('回落') >= 0, '文案为回落止盈而非竞价卖');

  console.log('[2] 日线缺 T+1 根：旧误记 5.53% 竞价卖自动校正');
  c = makeCtx({ preSell: true });
  r = await c.Record.fillReturns();
  items = c.Record.load()['20261222'].items;
  ok(r.corrected === 2, '校正 2 笔');
  ok(items[1].sell === 10.91 && items[1].ret === 7.7, '良品铺子从 10.69/+5.53% 校正为 10.91/+7.70%');
  ok(items[0].sell === 5.54 && items[0].ret === 1.28, '融发核电从 5.45/-0.37% 校正为 5.54/+1.28%');
  // 幂等
  r = await c.Record.fillReturns();
  ok(r.corrected === 0 && r.filled === 0, '重复点结算不重复校正');

  console.log('[3] 历史日期（距今>4天）不误用今日分时');
  c = makeCtx();
  const oldStore = c.Record.load();
  oldStore['20261201'] = { date: '20261201', items: [
    { rank: 1, code: '603719', name: '良品铺子', buy: 9.0, sell: 9.3, ret: 3.33, status: '已结算', exitMode: '竞价卖' }
  ] };
  c.API.fetchDailyOpen = async code => ({
    '603719': [
      { date: '20261130', open: 8.2, close: 8.2, high: 8.2, low: 8.2 },
      { date: '20261201', open: 8.2, close: 9.0, high: 9.0, low: 8.1 }
    ]
  }[code] || []);
  r = await c.Record.fillReturns();
  ok(oldStore['20261201'].items[0].ret === 3.33 && !oldStore['20261201'].items[0].exitSig,
    '12-01 历史记录不被今日分时误校正');

  console.log('[4] API.today8 已导出');
  ok(typeof c.API.today8 === 'function', 'API.today8 可用');

  console.log('\n结果: PASS=' + pass + ' FAIL=' + fail);
  if (fail) process.exit(1);
})();
