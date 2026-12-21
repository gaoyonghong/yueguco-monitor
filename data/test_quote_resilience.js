/* 行情刷新容错验证：空响应重试 / 域名轮换 / 腾讯兜底 / 常驻轮询 */
const vm = require('vm'), fs = require('fs'), path = require('path');
const root = process.cwd();

const emQuotes = { data: { diff: [
  { f12: '000001', f14: '上证指数', f2: 3200.5, f3: 1.2, f4: 38, f5: 1e8, f6: 2e9, f8: 0.5, f10: 1.1, f15: 3210, f16: 3180, f17: 3190, f18: 3162.5 }
] } };
const txText = 'v_sh000001="1~上证指数~000001~3200.50~3162.50~3190.00~100000~0~0~3200.50~500~3200.00~300~3199.50~200~3199.00~100~3198.50~50~3201.00~600~3201.50~700~3202.00~800~3202.50~900~3203.00~1000~~20261209150000~38.00~1.20~3210.00~3180.00~3210.00~100000~200000000~0.50~14.2~~3210.00~3180.00~1.00~300000000000~320000000000~1.5~3268.00~3093.00~1.10";';

function makeCtx(bridge) {
  const store = {};
  const ctx = {
    console, Date, Math, JSON, Object, Array, Promise, Number, String, parseFloat, parseInt,
    isFinite, encodeURIComponent, setTimeout, clearTimeout,
    setInterval: () => 1, clearInterval: () => {},
    AbortController: class { constructor(){ this.signal={} } abort(){} },
    localStorage: { getItem: k => store[k] || null, setItem: (k,v) => { store[k] = v } },
    window: { AndroidBridge: bridge },
    navigator: {},
    document: { getElementById: () => null, addEventListener: () => {}, querySelectorAll: () => [] }
  };
  bridge._ctx = ctx;
  vm.createContext(ctx);
  ['config.js', 'api.js', 'engine.js', 'logger.js'].forEach(f =>
    vm.runInContext(fs.readFileSync(path.join(root, 'app', f), 'utf8'), ctx));
  vm.runInContext('this.__API=API; this.__Engine=Engine;', ctx);
  return ctx;
}

function bridgeWith(pattern) {
  let call = 0;
  const bridge = {
    httpGetAsync: (url, id) => {
      call++;
      let resp;
      if (url.indexOf('gtimg.cn') >= 0) resp = txText; // 腾讯返回GBK文本(此处用UTF8模拟)
      else if (pattern === 'empty-first' && call === 1) resp = '';        // 第一次空响应
      else if (pattern === 'em-always-empty') resp = '';                   // 东财一直空
      else resp = JSON.stringify(emQuotes);
      setTimeout(() => bridge._ctx.window.__httpCallback(id, resp), 1);
    },
    _ctx: null
  };
  return bridge;
}
(async () => {
  console.log('=== 1. 空响应自动重试 ===');
  let ctx = makeCtx(bridgeWith('empty-first'));
  let q = await ctx.__API.fetchQuotes(['1.000001']);
  console.log('  结果:', q['000001'] ? q['000001'].name + ' ' + q['000001'].price : '空');
  console.log(q['000001'] ? '  ✓ 空响应后重试成功' : '  ✗ 失败');

  console.log('\n=== 2. 东财全空 → 腾讯兜底 ===');
  ctx = makeCtx(bridgeWith('em-always-empty'));
  q = await ctx.__API.fetchQuotes(['1.000001']);
  console.log('  结果:', q['000001'] ? q['000001'].name + ' ' + q['000001'].price : '空');
  console.log(q['000001'] && q['000001'].name.indexOf('上证') >= 0 ? '  ✓ 腾讯兜底成功' : '  ✗ 失败');

  console.log('\n=== 3. 常驻轮询：不点启动也刷新 ===');
  ctx = makeCtx(bridgeWith('normal'));
  const E = ctx.__Engine;
  console.log('  初始 running:', E.state.running, '(应为false)');
  await E.tick(); // 模拟 startTicker 内部首帧调用（running=false 时）
  const st = E.state.stats;
  console.log('  tick后: lastQuoteTs=', !!st.lastQuoteTs, 'quoteFails=', st.quoteFails, 'scanned=', st.scanned);
  console.log(st.lastQuoteTs && st.scanned === 125 && st.quoteFails === 0 ? '  ✓ 未启动也能拉到行情' : '  ✗ 失败');

  console.log('\n=== 4. 手动刷新清缓存 ===');
  ctx.__API.clearCache();
  console.log('  clearCache 后无异常 ✓');

  console.log('\n=== 全部验证完成 ===');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
