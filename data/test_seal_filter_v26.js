/* v26 回归测试：高风险秒板买入过滤（风险分接入买入过滤） */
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
  const ctx = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON, localStorage: mkStorage(),
    CONFIG: CFG,
    API: { setMinuteCacheTtl: () => {}, getDataSource: () => 'east' },
    POOL: [], TDX_BLOCKS: { blocks: [] },
    SellMonitor: { enabled: () => false, check: () => {} }, Notify: undefined,
    fetch: () => Promise.reject(new Error('no net'))
  });
  vm.createContext(ctx);
  return vm.runInContext(src + '\n;Engine', ctx);
}
const Eng = loadEngine();

console.log('=== 1. 配置阈值已就绪 ===');
ok(CFG.thresholds.sealRiskHigh === 60, '高风险线默认60');
ok(CFG.thresholds.sealRiskMedium === 35, '中风险线默认35');
ok(CFG.thresholds.sealRiskFilterBuy === 1, '买入过滤默认开启');

console.log('=== 2. 高风险秒板：拦截买入导向提醒 ===');
// 构造德生12/15高风险封板状态（先注入分时，再评分，才能算出秒板因子）
Eng.state.minute['002908'] = [{ time: '0935', price: 7.14, cumVol: 61225, cumAmt: 0 }];
const highRisk = Eng.sealRisk({ code: '002908', name: '德生科技' },
  { price: 7.14, prevClose: 6.49, open: 6.84, chg: 10.02 }, { pos60: 72 });
ok(highRisk.level === 'high', '德生高风险评分成立（实际' + highRisk.level + '/' + highRisk.score + '）');
Eng.state.sealRiskState['002908'] = highRisk; // evalStock 每轮注入
['fast_rise', 'near_limit', 'combo_and', 'system_b', 'board_sync', 'board_core_sync', 'combo_board_and'].forEach(id => {
  ok(Eng.buyFilterBlocked('002908', id) === true, '高风险拦截买入提醒: ' + id);
});
ok(Eng.buyFilterBlocked('002908', 'sealed_limit') === false, '风险提醒本身(sealed_limit)不被拦截');

console.log('=== 3. 中风险/无封板：放行买入提醒 ===');
Eng.state.minute['000002'] = [{ time: '0945', price: 11.0, cumVol: 100, cumAmt: 0 }];
const midRisk = Eng.sealRisk({ code: '000002', name: '中位股' },
  { price: 11.0, prevClose: 10.0, open: 10.3, chg: 10 }, { pos60: 55 });
ok(midRisk.level === 'medium', '中风险评分成立（实际' + midRisk.level + '/' + midRisk.score + '）');
Eng.state.sealRiskState['000002'] = midRisk;
ok(Eng.buyFilterBlocked('000002', 'fast_rise') === false, '中风险不拦截买入提醒');
Eng.state.sealRiskState['000001'] = { level: 'low', score: 10 };
ok(Eng.buyFilterBlocked('000001', 'fast_rise') === false, '低风险不拦截买入提醒');
ok(Eng.buyFilterBlocked('999999', 'fast_rise') === false, '未封板(无风险状态)不拦截');

console.log('=== 4. 开关关闭：全部放行 ===');
Eng.setThreshold('sealRiskFilterBuy', 0);
ok(Eng.buyFilterBlocked('002908', 'fast_rise') === false, '关闭开关后高风险也不拦截');
Eng.setThreshold('sealRiskFilterBuy', 1);
ok(Eng.buyFilterBlocked('002908', 'fast_rise') === true, '重新开启后恢复拦截');

console.log('=== 5. 风险分界线可改 ===');
Eng.state.thresholds.sealRiskHigh = 90;
const strictRisk = Eng.sealRisk({ code: '002908', name: '德生科技' },
  { price: 7.14, prevClose: 6.49, open: 6.84, chg: 10.02 }, { pos60: 72 });
ok(strictRisk.score < 90 && strictRisk.level !== 'high', '高风险线调高后德生不再判高风险(实际' + strictRisk.level + '/' + strictRisk.score + ')');
Eng.state.thresholds.sealRiskHigh = 60;

console.log('=== 6. 源码接线检查 ===');
const engSrc = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
ok(/function buyFilterBlocked/.test(engSrc), '引擎含过滤判定函数');
ok(/if \(buyFilterBlocked\(evalItem\.stock\.code, hit\.id\)\)/.test(engSrc), 'emitAlert 入口调用过滤');
ok(/if \(sealedOK && risk\) S\.sealRiskState\[s\.code\] = risk; else delete S\.sealRiskState\[s\.code\]/.test(engSrc), 'evalStock 维护风险状态(未封板清空)');
ok(/sealRiskHigh\) \|\| 60/.test(engSrc), '风险等级用可配置阈值');
const uiSrc = fs.readFileSync(path.join(APP, 'ui.js'), 'utf8');
ok(/sealRiskFilterBuy/.test(uiSrc) && /sealRiskHigh/.test(uiSrc), '设置页暴露过滤开关与阈值');

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
