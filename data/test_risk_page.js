/* v33 回归测试：风控独立界面 + riskBoard 全池风险打分接口 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const APP = path.join(__dirname, '..', 'app');
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } }
function mkStorage() { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; }

const cfgSrc = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
const CFGc = vm.createContext({ console, Date, Math, JSON });
vm.runInContext(cfgSrc, CFGc);
const CFG = vm.runInContext('CONFIG', CFGc);

function loadEngine() {
  const src = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
  const pool = [
    { code: '000001', name: '低位股', mkt: '0' },
    { code: '000002', name: '触板高位股', mkt: '0' },
    { code: '000003', name: '无行情股', mkt: '0' }
  ];
  const ctx = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON, localStorage: mkStorage(),
    CONFIG: CFG,
    API: { setMinuteCacheTtl: () => {}, getDataSource: () => 'east' },
    POOL: pool, TDX_BLOCKS: { blocks: [] },
    SellMonitor: { enabled: () => false, check: () => {} },
    fetch: () => Promise.reject(new Error('no net'))
  });
  vm.createContext(ctx);
  return vm.runInContext(src + '\n;Engine', ctx);
}
const Eng = loadEngine();

console.log('=== 1. riskBoard 接口存在且导出 ===');
ok(typeof Eng.riskBoard === 'function', 'Engine.riskBoard 已导出');

console.log('=== 2. 全池打分：有行情的股才纳入，已触板优先、分数降序 ===');
Eng.state.index = { above: true, chg: 1.2, price: 3200, ma20: 3100, up: true, ok: true };
Eng.state.quotes = {
  '000001': { price: 10.2, prevClose: 10, open: 9.9, chg: 2, volRatio: 1.5 },
  '000002': { price: 11.0, prevClose: 10, open: 10.8, chg: 10, volRatio: 5 }  // 触板
};
Eng.state.daily['000001'] = [{ date: '2026-12-17', close: 10, high: 10 }];
Eng.state.daily['000002'] = [{ date: '2026-12-17', close: 10, high: 10 }];
const rows = Eng.riskBoard();
ok(rows.length === 2, '仅2只有行情股纳入（无行情股被排除）');
ok(rows[0].code === '000002' && rows[0].sealed === true, '已触板股排首位且标记sealed');
ok(rows[0].score >= 60 && ['high', 'extreme'].indexOf(rows[0].level) >= 0, '高位高开触板股评为高风险');
ok(rows.every(r => typeof r.score === 'number' && r.score >= 0 && r.score <= 100), '所有风险分在0-100');
ok(rows.every(r => r.label && r.advice && r.breakRate >= 0), '每行含分层标签/建议/炸板率');
ok(rows[0].detail && rows[0].detail.length > 0, '高风险股含因子明细detail');

console.log('=== 3. 结构完整性（HTML/tab/CSS/main 接线） ===');
const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
const ui = fs.readFileSync(path.join(APP, 'ui.js'), 'utf8');
const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
const css = fs.readFileSync(path.join(APP, 'css.css'), 'utf8');
const boardsIdx = html.indexOf('id="page-boards"');
const reviewIdx = html.indexOf('id="page-review"');
const riskIdx = html.indexOf('id="page-risk"');
ok(riskIdx > boardsIdx && riskIdx < reviewIdx, '风控页位于板块页之后、复盘页之前');
ok(/data-page="risk"/.test(html) && /data-page="boards"/.test(html), 'tabbar 含风控tab');
ok(html.indexOf('data-page="risk"') > html.indexOf('data-page="boards"'), '风控tab在板块tab之后');
ok(/renderRisk/.test(ui) && /renderRisk,/.test(ui), 'UI.renderRisk 定义且导出');
ok(/UI\.renderRisk\(\)/.test(main), 'main.js 切到风控页时调用 renderRisk');
ok(/riskList/.test(main) && /riskRefresh/.test(main), 'main.js 绑定风控列表点击与刷新按钮');
ok(/\.risk-item/.test(css) && /\.risk-score/.test(css), 'CSS 含风控页样式');
ok(/grid-template-columns:repeat\(11,1fr\)/.test(css) || /\.tabbar\{[^}]*overflow-x:auto/.test(css), 'tabbar 支持11列或横向滚动');

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
