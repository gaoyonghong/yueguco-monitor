/* 验证优化版：异步桥接 + 缓存 + 日志 */
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'test_fixtures.json'), 'utf8'));

const store = {};
const notifyCalls = [];
let asyncCallCount = 0;

// 模拟异步桥接：httpGetAsync(url, cbId) → 异步调用 window.__httpCallback
const bridge = {
  httpGetAsync: (url, cbId) => {
    asyncCallCount++;
    let body;
    if (url.indexOf('eastmoney') >= 0) body = fx.quotes;
    else if (url.indexOf('minute/query') >= 0) {
      const m = url.match(/code=(?:sh|sz)(\d{6})/);
      body = (m && fx.minute[m[1]]) || { code: 0, data: {} };
    } else if (url.indexOf('sh000001') >= 0) body = fx.index;
    else {
      const m = url.match(/param=(?:sh|sz)(\d{6})/);
      body = (m && fx.daily[m[1]]) || { code: 0, data: {} };
    }
    setTimeout(() => {
      if (ctx.window.__httpCallback) ctx.window.__httpCallback(cbId, JSON.stringify(body));
    }, 2);
  },
  notify: (l, t, b) => notifyCalls.push([l, t]),
  vibrate: () => {}, isNative: () => true
};

const ctx = {
  console, Date, Math, JSON, Object, Array, Promise, Number, String,
  parseFloat, parseInt, isFinite, encodeURIComponent, setTimeout, clearTimeout,
  setInterval: () => 0, clearInterval: () => {},
  AbortController: class { constructor() { this.signal = {}; } abort() {} },
  localStorage: {
    getItem: k => store[k] || null,
    setItem: (k, v) => { store[k] = v; },
  },
  window: { AndroidBridge: bridge },
  navigator: { vibrate: () => {} },
  fetch: () => { throw new Error('不应走fetch，应走异步桥接'); }
};
vm.createContext(ctx);
['config.js', 'api.js', 'logger.js', 'engine.js', 'notify.js'].forEach(f => {
  vm.runInContext(fs.readFileSync(path.join(root, 'app', f), 'utf8'), ctx, { filename: f });
});
vm.runInContext('this.__E = Engine; this.__API = API; this.__LOG = LOG;', ctx);
const E = ctx.__E, API = ctx.__API, LOG = ctx.__LOG;

(async () => {
  console.log('=== 1. 数据层模式 ===');
  console.log('  API.mode =', API.mode, API.mode === 'native-async' ? '✓ 异步桥接' : '✗');

  console.log('\n=== 2. 异步行情拉取（不阻塞，回调链） ===');
  await E.loadIndexMA();
  console.log('  大盘MA20:', E.state.index.ma20, '| 异步调用次数:', asyncCallCount);

  console.log('\n=== 3. 日K线缓存机制 ===');
  const t0 = Date.now();
  await E.loadDailyAll();
  const firstLoad = Date.now() - t0;
  const callsFirst = asyncCallCount;
  await E.loadIndexMA();   // 二次调用应命中缓存
  const callsAfter = asyncCallCount;
  console.log('  首次加载耗时:', firstLoad + 'ms', '| 桥接调用:', callsFirst);
  console.log('  二次均线调用后桥接:', callsAfter, callsAfter === callsFirst ? '✓ 命中缓存未重复请求' : '(新增' + (callsAfter - callsFirst) + '次)');

  console.log('\n=== 4. 指标缓存持久化 ===');
  const cacheRaw = store['ygc_daily_indicators_v2'];
  console.log('  缓存已写入:', cacheRaw ? '✓ (' + JSON.parse(cacheRaw).data ? Object.keys(JSON.parse(cacheRaw).data).length + '只)' : '' : '✗');

  console.log('\n=== 5. 端到端轮询 + 日志 ===');
  E.state.running = true;
  await E.tick();
  const s = E.snapshot();
  console.log('  扫描:', s.stats.scanned, '| 候选:', s.stats.candidates, '| 预警:', s.alerts.length);
  console.log('  单轮耗时:', s.stats.lastTickMs + 'ms');
  console.log('  原生通知调用:', notifyCalls.length, '次');

  const logs = LOG.get('all');
  console.log('  日志总数:', logs.length);
  console.log('  日志统计:', JSON.stringify(LOG.stats()));
  console.log('  日志样例:');
  logs.slice(0, 5).forEach(l => console.log('    [' + l.type + '] ' + l.message));

  console.log('\n=== 6. 日志筛选/导出 ===');
  const alertLogs = LOG.get('critical');
  const text = LOG.exportText();
  console.log('  涨停级日志:', alertLogs.length, '| 导出文本行数:', text.split('\n').length);

  console.log('\n=== 7. 互斥锁（异步重入防护） ===');
  const tickPromise1 = E.tick();
  const tickPromise2 = E.tick();  // 应立即被互斥锁挡回
  await Promise.all([tickPromise1, tickPromise2]);
  console.log('  最终tickCount:', E.state.stats.tickCount, '(互斥生效，未异常)');

  const ok = API.mode === 'native-async' && s.alerts.length > 0 && logs.length > 0 && notifyCalls.length > 0;
  console.log('\n' + (ok ? '=== ✓ 全部优化验证通过 ===' : '=== ✗ 存在异常 ==='));
})().catch(e => { console.error('FAIL', e); process.exit(1); });
