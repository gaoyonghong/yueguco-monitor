/* v24 回归测试：分时刷新周期可选 + 缓存TTL跟随 + tick频率取min + 行情/分时节流独立 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const APP = path.join(__dirname, '..', 'app');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } }

function mkStorage() {
  const m = {};
  return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, _m: m };
}
// 加载脚本并返回其顶层 const 导出（vm 中 const 不挂 context，需末尾求值取出）
function load(name, exportName, extra) {
  const src = fs.readFileSync(path.join(APP, name), 'utf8');
  const ctx = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON,
    localStorage: mkStorage()
  }, extra || {});
  vm.createContext(ctx);
  const exp = vm.runInContext(src + '\n;' + exportName, ctx);
  return { ctx, exp };
}
const engSrc = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
const uiSrc = fs.readFileSync(path.join(APP, 'ui.js'), 'utf8');
const mainSrc = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');

console.log('=== 1. config 默认值 ===');
const cfg = load('config.js', 'CONFIG').exp;
ok(cfg.poll.minuteMs === 1000, 'config.poll.minuteMs 默认 1000ms (1秒)');
ok(cfg.poll.quoteMs === 3000, 'config.poll.quoteMs 默认 3000ms');

console.log('=== 2. API 分时缓存TTL可配置 ===');
const api = load('api.js', 'API').exp;
ok(typeof api.setMinuteCacheTtl === 'function', 'API 暴露 setMinuteCacheTtl');

console.log('=== 3. engine 分时周期读取/持久化/切换 ===');
let ttlSet = null;
const st = mkStorage();
const e = load('engine.js', 'Engine', {
  CONFIG: cfg,
  API: { setMinuteCacheTtl: ms => { ttlSet = ms; }, getDataSource: () => 'east' },
  POOL: [{ code: '000001', name: '平安银行', mkt: '0', secid: '0.000001' }],
  TDX_BLOCKS: { blocks: [{ key: 'YGC', stocks: [{ code: '000001', name: '平安银行', mkt: '0', secid: '0.000001' }] }] },
  SellMonitor: { enabled: () => false, check: () => {} },
  Notify: undefined,
  fetch: () => Promise.reject(new Error('no net')),
  localStorage: st
});
const Eng = e.exp;
ok(Eng.state.minuteInterval === 1000, '初始 minuteInterval=1000 (新装默认)');
ok(ttlSet === 1000, '初始化时已把 1000ms 同步给 API 缓存TTL');

Eng.setMinuteInterval(5000);
ok(Eng.state.minuteInterval === 5000, 'setMinuteInterval(5000) 生效');
ok(ttlSet === 5000, '切换后 API 缓存TTL 同步为 5000');
ok(Eng.state.lastMinuteLoad === 0, '切换后 lastMinuteLoad 重置为0(立即拉新分时)');
Eng.setMinuteInterval(777);
ok(Eng.state.minuteInterval === 1000, '非法值回退默认1000');

console.log('=== 4. 持久化：重进后读取 ===');
const saved = JSON.parse(st.getItem(cfg.storageKey));
ok(saved.minuteInterval === 1000, 'minuteInterval 已写入 localStorage');
ok(saved.settingsVer === 24, 'settingsVer 迁移到 24');
st.setItem(cfg.storageKey, JSON.stringify({ minuteInterval: 5000, settingsVer: 24 }));
const e2 = load('engine.js', 'Engine', {
  CONFIG: cfg,
  API: { setMinuteCacheTtl: () => {}, getDataSource: () => 'east' },
  POOL: [], TDX_BLOCKS: { blocks: [] },
  SellMonitor: { enabled: () => false, check: () => {} }, Notify: undefined,
  fetch: () => Promise.reject(new Error('no net')),
  localStorage: st
});
ok(e2.exp.state.minuteInterval === 5000, '老存档 minuteInterval=5000 被正确恢复');

console.log('=== 5. tick 频率取 min(行情, 分时) ===');
ok(/const base = Math\.min\(q, m\)/.test(engSrc), 'scheduleNext 用 min(行情,分时) 作为 tick 基准');
ok(/needQuote = nowMs - \(S\.lastQuoteLoad \|\| 0\) >= \(S\.pollInterval/.test(engSrc), '行情按 pollInterval 节流');
ok(/needMinute = nowMs - \(S\.lastMinuteLoad \|\| 0\) >= S\.minuteInterval/.test(engSrc), '分时按 minuteInterval 节流');
ok(/if \(needQuote\) \{[\s\S]*?await loadQuotes\(\)/.test(engSrc), 'loadQuotes 只在 needQuote 时调用');

console.log('=== 6. UI 与事件绑定 ===');
ok(/id="minuteSelect"/.test(html) && /value="1000" selected>1 秒/.test(html), '设置页有分时刷新下拉，默认1秒');
ok(/\$\('minuteSelect'\)/.test(uiSrc) && /s\.minuteInterval/.test(uiSrc), 'UI renderPrefs 回填分时周期');
ok(/minuteSelect.*setMinuteInterval/.test(mainSrc), 'main.js 绑定 change 事件到 setMinuteInterval');

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
