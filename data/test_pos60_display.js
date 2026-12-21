/* 诊断：股池分位(pos60)不显示 — 完整链路确定性测试 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const APP = path.join(__dirname, '../app');

let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log('  PASS', m); } else { fail++; console.log('  FAIL', m); } }

const cfgSrc = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
const CONFIG = (() => { const c = { console, Math, JSON, Date }; vm.createContext(c); vm.runInContext(cfgSrc + '\nglobalThis.CONFIG = CONFIG;', c); return c.CONFIG; })();

// 造 65 根日K：价格从 10 线性涨到 20，最后一根 close=20
function makeBars() {
  return Array.from({ length: 65 }, (_, i) => ({
    date: '2026-01-' + String(i % 28 + 1).padStart(2, '0'),
    open: 10 + i * 0.15, close: 10 + i * 0.15,
    high: 10.2 + i * 0.15, low: 9.8 + i * 0.15, volume: 1000
  }));
}
const MOCK_BARS = makeBars();
const MOCK_QUOTES = { '000001': { price: 20, chg: 2, name: '测试股' } };

const store = {};
const ctx = Object.assign({
  console, setTimeout, clearTimeout, Date, Math, JSON,
  localStorage: { getItem: k => (store[k] || null), setItem: (k, v) => { store[k] = v; } },
  CONFIG,
  API: {
    fetchDaily: async () => MOCK_BARS,
    fetchQuotes: async () => MOCK_QUOTES,
    fetchKplReasons: async () => ({}),
    mapLimit: async (items, n, fn, cb) => {
      const out = [];
      for (let i = 0; i < items.length; i++) { out.push(await fn(items[i]).catch(() => null)); if (cb) cb(i + 1, items.length); }
      return out;
    },
    fetchStockBoards: async () => [], fetchBoardQuote: async () => null, fetchBoardTopStocks: async () => [],
    fetchMinute: async () => [], httpGetAsync: () => {}, clearCache: () => {}
  },
  POOL: [{ code: '000001', name: '测试股', mkt: '0', secid: '0.000001' }],
  TDX_BLOCKS: { blocks: [] },
  SellMonitor: { enabled: () => false }, Notify: undefined,
});
vm.createContext(ctx);
const engineSrc = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
vm.runInContext(engineSrc + '\nglobalThis.ENGINE = Engine;', ctx);
const E = ctx.ENGINE;

(async () => {
  console.log('== 分位完整链路 ==');
  // 1. 初始（无缓存）：pos60 应为 null
  let s0 = E.snapshot().stocks[0];
  ok(s0.pos60 === null, '初始无缓存时 pos60=null（显示 --）');

  // 2. 跑 loadDailyAll 后：pos60 应有值
  await E.loadDailyAll(null, true);
  let s1 = E.snapshot().stocks[0];
  ok(s1.pos60 != null, 'loadDailyAll 后 pos60 有值 = ' + s1.pos60);
  // 价格20，区间[9.8, 20.2]（high=close+0.2），pos60=(20-9.8)/(20.2-9.8)=97.8
  ok(s1.pos60 > 90, '价格处于区间顶部 → pos60>90（实际 ' + s1.pos60 + '）');

  // emit update：loadDailyAll 完成后应主动触发 UI 刷新（这是"不显示"的核心修复）
  let updated = 0;
  E.on('update', () => { updated++; });
  await E.loadDailyAll(null, true);
  ok(updated >= 1, 'loadDailyAll 完成后主动 emit(update)（' + updated + '次），分位立即刷新');

  // 3. 指标缓存是否落盘
  const DAILY_CACHE_KEY = 'ygc_daily_indicators_v2';
  ok(!!store[DAILY_CACHE_KEY], 'loadDailyAll 后指标缓存已写盘');

  // 4. 重新加载 engine（模拟重进APP），应命中缓存秒开
  const store2 = Object.assign({}, store);
  const ctx2 = Object.assign({}, ctx, {
    localStorage: { getItem: k => (store2[k] || null), setItem: (k, v) => { store2[k] = v; } },
  });
  // 重新造一个干净 context 复用 API mocks
  const ctx3 = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON, CONFIG,
    localStorage: { getItem: k => (store2[k] || null), setItem: (k, v) => { store2[k] = v; } },
    API: ctx.API, POOL: ctx.POOL, TDX_BLOCKS: ctx.TDX_BLOCKS, SellMonitor: ctx.SellMonitor, Notify: undefined,
  });
  vm.createContext(ctx3);
  vm.runInContext(engineSrc + '\nglobalThis.ENGINE = Engine;', ctx3);
  const E2 = ctx3.ENGINE;
  let s2 = E2.snapshot().stocks[0];
  ok(s2.pos60 != null, '重进APP命中缓存 pos60 有值 = ' + s2.pos60);

  // 5. 缓存过期判断（3天）—— 用旧 ts
  const stale = JSON.parse(store2[DAILY_CACHE_KEY]);
  stale.ts = Date.now() - 4 * 86400 * 1000;
  const store3 = Object.assign({}, store2);
  store3[DAILY_CACHE_KEY] = JSON.stringify(stale);
  const ctx4 = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON, CONFIG,
    localStorage: { getItem: k => (store3[k] || null), setItem: (k, v) => { store3[k] = v; } },
    API: ctx.API, POOL: ctx.POOL, TDX_BLOCKS: ctx.TDX_BLOCKS, SellMonitor: ctx.SellMonitor, Notify: undefined,
  });
  vm.createContext(ctx4);
  vm.runInContext(engineSrc + '\nglobalThis.ENGINE = Engine;', ctx4);
  ok(ctx4.ENGINE.snapshot().stocks[0].pos60 === null, '缓存超3天过期 → pos60=null（需后台重拉）');

  console.log('\n结果：' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})();
