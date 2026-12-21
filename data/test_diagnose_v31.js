/* v31 诊断回归：预警遗漏/晚报 + 后台断连 + 详情东财可选
 * 先跑 FAIL 复现根因，修复后应全 PASS */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mkStorage = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; };

const cfgSrc = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
const CFGc = vm.createContext({ console, Date, Math, JSON });
vm.runInContext(cfgSrc, CFGc);
const CFG = vm.runInContext('CONFIG', CFGc);

function loadEngine(overrides) {
  let src = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
  const extra = ['startTicker', 'poke', 'quickEval'].filter(n => new RegExp('function\\s+' + n + '\\s*\\(').test(src));
  src = src.replace('clearAlertHistory, scanBoardWatch, heartbeat, localDay,',
    'clearAlertHistory, scanBoardWatch, heartbeat, localDay, ' + extra.join(', ') + ',');
  const ctx = Object.assign({
    console: { warn: () => {}, log: () => {}, error: () => {} }, setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, localStorage: mkStorage(), CONFIG: CFG,
    API: {
      setMinuteCacheTtl: () => {}, getDataSource: () => 'east', mode: 'east', clearCache: () => {},
      fetchQuotes: () => Promise.resolve([]), fetchDaily: () => Promise.resolve([]),
      fetchIndexDaily: () => Promise.resolve([]), fetchMinute: () => Promise.resolve([]),
      fetchKplReasonDay: () => Promise.resolve([]), fetchBoardList: () => Promise.resolve([]),
      fetchKplReasons: () => Promise.resolve({}), fetchStockBoards: () => Promise.resolve([]),
      fetchBoardQuote: () => Promise.resolve(null), fetchBoardTopStocks: () => Promise.resolve([]),
      fetchBoardCoreStocks: () => Promise.resolve([]), fetchLimitUpPool: () => Promise.resolve({ list: [] }),
      fetchStockBoards: () => Promise.resolve([])
    },
    POOL: [{ code: '002908', name: '德生科技', mkt: '0' }], TDX_BLOCKS: { blocks: [] },
    SellMonitor: { enabled: () => false, check: () => {} }, Notify: undefined,
    fetch: () => Promise.reject(new Error('no net'))
  }, overrides || {});
  vm.createContext(ctx);
  return vm.runInContext(src + '\n;Engine', ctx);
}

(async () => {
  console.log('=== 1. 诊断：原生唤醒被 tick 互斥锁丢弃（预警遗漏根因） ===');
  let quoteCalls = 0;
  let release;
  const gate = new Promise(r => { release = r; });
  const engA = loadEngine();
  engA.state.running = true;
  engA.state.pollInterval = 0;
  ok(typeof engA.poke === 'function', '引擎暴露 poke() 给原生唤醒');
  engA.startTicker();
  ok(!!(engA.state.timers && engA.state.timers.heartbeat), '独立心跳定时器在跑（tick 卡住时心跳不断）');

  // 真实行为：tick 卡住时原生唤醒排队，上一轮结束后补跑（旧版直接 return 丢轮 → 漏报）
  let releaseQuote;
  const quoteGate = new Promise(r => { releaseQuote = r; });
  const engC = loadEngine({
    API: {
      setMinuteCacheTtl: () => {}, getDataSource: () => 'east', mode: 'east', clearCache: () => {},
      fetchKplReasonDay: () => Promise.resolve([]), fetchBoardList: () => Promise.resolve([]),
      fetchKplReasons: () => Promise.resolve({}), fetchStockBoards: () => Promise.resolve([]),
      fetchBoardQuote: () => Promise.resolve(null), fetchBoardTopStocks: () => Promise.resolve([]),
      fetchBoardCoreStocks: () => Promise.resolve([]), fetchLimitUpPool: () => Promise.resolve({ list: [] }),
      fetchMajorIndices: () => Promise.resolve([]), fetchDaily: () => Promise.resolve([]),
      fetchIndexDaily: () => Promise.resolve([]), fetchMinute: () => Promise.resolve([]),
      fetchQuotes: () => quoteGate.then(() => ({}))
    }
  });
  engC.state.running = true; engC.state.pollInterval = 0;
  engC.tick();                       // 卡在网络请求
  await sleep(20);
  engC.tick();                       // 原生唤醒撞上互斥锁
  ok(engC.state.tickPending === true, '撞锁时排队补偿而非直接丢弃唤醒');
  releaseQuote();
  await sleep(80);
  ok(engC.state.tickPending === false, '上一轮结束后补跑并清空排队标记');

  console.log('=== 2. 诊断：预警要等分时/板块数据加载完才发（晚报根因） ===');
  const engB = loadEngine();
  engB.state.running = true;
  engB.state.pollInterval = 0;
  engB.state.minuteInterval = 0;
  engB.state.thresholds.cooldown = 0;
  // 注入涨停行情，让 sealed_limit 立即命中
  engB.state.quotes['002908'] = {
    code: '002908', name: '德生科技', price: 7.14, prevClose: 6.49, open: 6.84,
    chg: 10.02, volRatio: 3, speed: 1, amount: 5e7
  };
  // 让分时与板块数据故意慢 1.5 秒
  const origTick = engB.tick;
  const ctxB = engB.state; // 仅状态；API 替换通过重新 loadEngine 传入 overrides 完成
  const slowEngine = loadEngine({
    API: (() => {
      const A = {
        setMinuteCacheTtl: () => {}, getDataSource: () => 'east', mode: 'east', clearCache: () => {},
        fetchKplReasonDay: () => Promise.resolve([]), fetchBoardList: () => Promise.resolve([]),
        fetchKplReasons: () => Promise.resolve({}), fetchStockBoards: () => Promise.resolve([]),
        fetchBoardQuote: () => Promise.resolve(null), fetchBoardCoreStocks: () => Promise.resolve([]),
        fetchLimitUpPool: () => Promise.resolve({ list: [] }),
        fetchQuotes: () => Promise.resolve({ '002908': { code: '002908', name: '德生科技', price: 7.14, prevClose: 6.49, open: 6.84, chg: 10.02, volRatio: 3, speed: 1, amount: 5e7 } }),
        fetchDaily: () => Promise.resolve([]), fetchIndexDaily: () => Promise.resolve([]),
        fetchMajorIndices: () => Promise.resolve([]),
        fetchMinute: () => new Promise(r => setTimeout(() => r([]), 1500)),
        fetchBoardTopStocks: () => new Promise(r => setTimeout(() => r([]), 1500))
      };
      return A;
    })()
  });
  slowEngine.state.running = true;
  slowEngine.state.pollInterval = 0;
  slowEngine.state.minuteInterval = 0;
  slowEngine.state.thresholds.cooldown = 0;
  const t0 = Date.now();
  slowEngine.tick();
  let waited = 0;
  while (!slowEngine.state.alerts.length && waited < 2500) { await sleep(20); waited += 20; }
  const alertDelay = Date.now() - t0;
  ok(slowEngine.state.alerts.length > 0, '慢分时下仍能产生预警');
  ok(alertDelay < 800, '封板/临近封板预警在行情到位后立即发出（实测 ' + alertDelay + 'ms，目标<800ms）');

  console.log('=== 3. 诊断：详情分时数据源可选东财 ===');
  const detailSrc = fs.readFileSync(path.join(APP, 'detail.js'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(APP, 'api.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
  ok(/detailSource|setDetailSource/.test(detailSrc), '详情弹层有独立数据源切换');
  ok(/东财|东方财富/.test(detailSrc) && /data-dsrc|dSourceBtn/.test(detailSrc + htmlSrc), '详情提供东财选项与切换按钮');
  ok(/fetchMinute[\s\S]{0,300}forceSrc|fetchDetailMinute/.test(apiSrc), 'API 支持按详情所选源强制取分时');

  // 真实行为：切换源并持久化
  const dctx = {
    console, Date, Math, JSON, Object, Array, Promise, Number, String, parseFloat, parseInt, isFinite,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {},
    localStorage: mkStorage(),
    document: {
      getElementById: () => ({ classList: { contains: () => false, add() {}, remove() {}, toggle() {} }, textContent: '', innerHTML: '', addEventListener() {} }),
      querySelectorAll: () => [], addEventListener: () => {}
    },
    window: {}, CONFIG: CFG,
    API: { fetchTrends: async () => null, fetchMinute: async () => [], fetchDepth: async () => null, fetchStockBoards: async () => [] },
    Engine: { state: { boards: {}, boardQuotes: {} }, snapshot: () => ({ stocks: [] }) },
    MiniChart: { hit: () => -1 }
  };
  dctx.window = dctx;
  vm.createContext(dctx);
  const D = vm.runInContext(detailSrc + '\n;Detail', dctx);
  ok(D.getDetailSource() === 'east', '详情分时源默认东财');
  D.setDetailSource('ths');
  ok(D.getDetailSource() === 'ths' && dctx.localStorage.getItem('ygc_detail_src') === 'ths', '可切同花顺并持久化');
  D.setDetailSource('east');

  console.log('=== 4. 诊断：Android 原生唤醒走 poke 且 watchdog 不盲目 reload ===');
  const svcSrc = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/yueguco/monitor/MonitorService.java'), 'utf8');
  ok(/Engine\.poke\(\)/.test(svcSrc), '原生每5秒唤醒调用 Engine.poke()（可恢复卡死的 ticker）');
  ok(/STALE_LIMIT_MS = (1[2-9]\d{3}|[2-9][1-9]\d{3})/.test(svcSrc), 'watchdog 停滞阈值放宽，避免后台节流误判');
  ok((svcSrc.match(/Engine\.poke\(\)/g) || []).length >= 3, '唤醒/心跳/watchdog/网络恢复均走 poke');
  ok(/staleFor > 5 \* 60 \* 1000/.test(svcSrc), 'reload 仅作为5分钟停滞后的最后手段');

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
