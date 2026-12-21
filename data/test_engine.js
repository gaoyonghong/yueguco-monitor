/* 引擎端到端验证：mock 浏览器环境 + 真实行情样本 */
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'test_fixtures.json'), 'utf8'));

const store = {};
function mockFetch(url) {
  let body;
  if (url.indexOf('eastmoney') >= 0) {
    body = fx.quotes;
  } else if (url.indexOf('minute/query') >= 0) {
    const m = url.match(/code=(?:sh|sz)(\d{6})/);
    body = (m && fx.minute[m[1]]) || { code: 0, data: {} };
  } else if (url.indexOf('sh000001') >= 0) {
    body = fx.index;
  } else {
    const m = url.match(/param=(?:sh|sz)(\d{6})/);
    body = (m && fx.daily[m[1]]) || { code: 0, data: {} };
  }
  return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
}

const ctx = {
  console, Date, Math, JSON, Object, Array, Promise, Number, String,
  parseFloat, parseInt, isFinite, encodeURIComponent, setTimeout, clearTimeout,
  setInterval: () => 0, clearInterval: () => {},
  AbortController: class { constructor(){ this.signal = {}; } abort(){} },
  localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } },
  window: {}, navigator: { vibrate: () => {} },
  fetch: mockFetch
};
vm.createContext(ctx);
['config.js', 'api.js', 'engine.js'].forEach(f => {
  vm.runInContext(fs.readFileSync(path.join(root, 'app', f), 'utf8'), ctx, { filename: f });
});
vm.runInContext('globalThis.E = Engine;', ctx);
const E = ctx.E;

(async () => {
  console.log('=== 1. 大盘均线计算 ===');
  await E.loadIndexMA();
  console.log('  MA20:', E.state.index.ma20, ' 现价:', E.state.index.price, ' 涨幅:', E.state.index.chg, '%');

  console.log('\n=== 2. 加载日K线(125只, mock) ===');
  const n = await E.loadDailyAll();
  console.log('  有K线股票数:', n);

  console.log('\n=== 3. 行情快照 + 并行判定 ===');
  E.state.running = true;   // 模拟已启动监控
  await E.tick();
  const s = E.snapshot();
  console.log('  监控股票:', s.stats.scanned, ' 候选股:', s.stats.candidates, ' 预警数:', s.alerts.length);
  console.log('  大盘环境:', s.index.ok ? '满足' : '不满足');

  console.log('\n=== 4. 预警明细 ===');
  s.alerts.forEach(a => {
    console.log('  [' + a.level + '] ' + a.name + '(' + a.code + ') ' + a.label
      + ' | 价' + a.price + ' 涨' + a.chg + '%' + (a.pos60 != null ? ' 分位' + a.pos60 + '%' : ''));
  });

  console.log('\n=== 5. 低位股统计 ===');
  const lows = s.stocks.filter(x => x.pos60 != null && x.pos60 < 30);
  console.log('  60日分位<30%的股票数:', lows.length, '/', s.stocks.filter(x => x.pos60 != null).length);
  console.log('  样例:', lows.slice(0, 6).map(x => x.name + '(' + x.pos60 + '%)').join(' '));

  console.log('\n=== 6. 涨停价计算验证 ===');
  [['002131','4.22','利欧股份'], ['300695','x','兆丰股份'], ['688797','x','臻宝科技']].forEach(([c,p,nm]) => {
    // 通过预警里的limit字段间接验证
    const a = s.alerts.find(x => x.code === c);
    if (a && a.rise) console.log(' ', c, nm, '预警meta:', JSON.stringify(a.rise));
  });

  console.log('\n=== 7. 条件开关 independence ===');
  const before = s.alerts.length;
  E.toggleRule('near_limit');
  E.toggleRule('sealed_limit');
  E.state.alerts = [];
  E.state.alertKeys = {};
  await E.tick();
  console.log('  关闭涨停类条件后预警数:', E.state.alerts.length, '(之前', before, ')');

  console.log('\n=== 验证完成 ===');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
