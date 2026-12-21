/* v33 回归测试：通达信桥接股池同步 + 公式信号接入 + 静态快照一致 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const APP = path.join(__dirname, '..', 'app');
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } }
function mkStorage() { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; }
function loadCfg() {
  const c = vm.createContext({ console, Date, Math, JSON });
  vm.runInContext(fs.readFileSync(path.join(APP, 'config.js'), 'utf8'), c);
  return vm.runInContext('CONFIG', c);
}
function loadEngine(API) {
  const src = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
  const cfg = loadCfg();
  const ctx = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON, localStorage: mkStorage(),
    CONFIG: cfg, API,
    POOL: [], TDX_BLOCKS: { blocks: [{ key: 'YGC', name: '月股池', count: 3, stocks: [
      { code: '600001', mkt: '1', secid: '1.600001', name: 'A' },
      { code: '600002', mkt: '1', secid: '1.600002', name: 'B' },
      { code: '600003', mkt: '1', secid: '1.600003', name: 'C' }
    ] }] },
    SellMonitor: { enabled: () => false, check: () => {} },
    fetch: () => Promise.reject(new Error('no net'))
  });
  vm.createContext(ctx);
  return vm.runInContext(src + '\n;Engine', ctx);
}

(async () => {
  console.log('=== 1. API 桥接函数导出 ===');
  const apiSrc = fs.readFileSync(path.join(APP, 'api.js'), 'utf8');
  const apiCtx = { console, setTimeout, clearTimeout, Date, Math, JSON,
    window: {}, fetch: () => Promise.reject(new Error('no net')), AbortController: class { abort() {} } };
  vm.createContext(apiCtx);
  const APIm = vm.runInContext(apiSrc + '\n;API', apiCtx);
  ok(typeof APIm.fetchTdxPool === 'function', 'API.fetchTdxPool 导出');
  ok(typeof APIm.fetchTdxBlocks === 'function', 'API.fetchTdxBlocks 导出');
  ok(typeof APIm.fetchTdxSignals === 'function', 'API.fetchTdxSignals 导出');
  ok(APIm.normBridgeUrl('192.168.1.10:8765') === 'http://192.168.1.10:8765', '桥接地址自动补 http://');

  console.log('=== 2. 动态股池同步（保留删减）===');
  const fakeAPI = {
    setMinuteCacheTtl: () => {}, getDataSource: () => 'east',
    fetchTdxPool: async (url, block) => ({ block, name: '月股池', updated: '2026-12-20 13:00:00', stocks: [
      { code: '600001', mkt: '1', secid: '1.600001' },
      { code: '600004', mkt: '1', secid: '1.600004' }  // 删B/C，加D
    ] }),
    fetchTdxSignals: async () => ({ seq: 2, signals: [
      { seq: 1, type: 'rise', label: '加速拉升', code: '600001', name: 'A', time: '093500', price: '10.5' },
      { seq: 2, type: 'seal_limit', label: '触及封板', code: '600004', name: 'D', time: '094000', price: '11.0' }
    ] })
  };
  const Eng = loadEngine(fakeAPI);
  Eng.setBridgeUrl('192.168.1.10:8765');
  ok(Eng.state.bridgeUrl.indexOf('8765') > 0, '桥接地址已保存');
  const r = await Eng.syncPoolFromTdx();
  ok(r.ok === true, '同步成功');
  ok(r.count === 2 && r.added === 1 && r.removed === 2, '统计 新增1/移除2 正确');
  const poolCodes = Eng.snapshot().stocks.map(s => s.code);
  ok(poolCodes.length === 2 && poolCodes.indexOf('600002') < 0 && poolCodes.indexOf('600004') >= 0, '内置股池被覆盖（删B/C，含D）');
  ok(Eng.state.syncedPool && Eng.state.syncedPool.block === 'YGC', '同步快照已记录');

  console.log('=== 3. 公式预警信号接入（seq 去重）===');
  let alerts = [];
  Eng.on('alert', a => alerts.push(a));
  const n1 = await Eng.pullTdxSignals();
  ok(n1 === 2, '首次拉取2条新信号');
  ok(alerts.length === 2 && alerts[0].source === 'TDX', '信号转为alert并标注TDX来源');
  ok(alerts[0].type === 'tdx_rise' && alerts[1].type === 'tdx_seal_limit', '信号类型映射正确');
  const n2 = await Eng.pullTdxSignals();
  ok(n2 === 0 && alerts.length === 2, '重复拉取不再触发（seq去重）');

  console.log('=== 4. 恢复内置股池 ===');
  Eng.restoreBuiltinPool();
  ok(Eng.state.syncedPool === null, '同步快照已清除');
  ok(Eng.snapshot().stocks.length === 3, '恢复后回到内置3只');

  console.log('=== 5. 静态快照已同步最新128只 ===');
  const cfg = loadCfg();
  ok(cfg.bridgeUrl !== undefined && cfg.bridgePoolBlock === 'YGC', 'config 含桥接默认配置');
  const blSrc = fs.readFileSync(path.join(APP, 'blocks.js'), 'utf8');
  const bl = JSON.parse(blSrc.slice(blSrc.indexOf('{'), blSrc.lastIndexOf('}') + 1));
  const ygc = bl.blocks.find(b => b.key === 'YGC');
  ok(ygc && ygc.count === 128, '内置 blocks.js YGC=128只');
  const cfgSrc = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
  const poolCfg = JSON.parse(cfgSrc.match(/const POOL = (\[.*?\]);/s)[1]);
  ok(poolCfg.length === 128, 'config.js POOL=128只');
  ok(poolCfg.some(s => s.code === '301172') && poolCfg.some(s => s.code === '301236'), '含新增君逸数码/软通动力');
  ok(ygc.stocks.some(s => s.code === '301172' && s.name === '君逸数码'), 'blocks.js 新股名称正确');

  console.log('=== 6. 桥接接口 / UI 接线 ===');
  ok(/\/pool\?block=/.test(apiSrc) && /\/signals/.test(apiSrc), 'api.js 含 /pool 与 /signals 拉取');
  const bridgePy = fs.readFileSync(path.join(__dirname, '..', 'tdx_bridge', 'bridge.py'), 'utf8');
  ok(/def read_block/.test(bridgePy) && /path == "\/pool"/.test(bridgePy), 'bridge.py 含 /pool 接口');
  const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
  ok(/id="bridgeUrl"/.test(html) && /id="bridgeSync"/.test(html), '设置页含桥接配置UI');
  const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
  ok(/syncPoolFromTdx/.test(main) && /setBridgeUrl/.test(main), 'main.js 绑定同步按钮');

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常:', e); process.exit(1); });
