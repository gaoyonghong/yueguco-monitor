/* v25 回归测试：秒板炸板风险评分 sealRisk */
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

function loadEngine(overrides) {
  const src = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
  const ctx = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON, localStorage: mkStorage(),
    CONFIG: CFG,
    API: { setMinuteCacheTtl: () => {}, getDataSource: () => 'east' },
    POOL: [], TDX_BLOCKS: { blocks: [] },
    SellMonitor: { enabled: () => false, check: () => {} }, Notify: undefined,
    fetch: () => Promise.reject(new Error('no net'))
  }, overrides || {});
  vm.createContext(ctx);
  return vm.runInContext(src + '\n;Engine', ctx);
}
const Eng = loadEngine();

console.log('=== 1. 德生科技12/15案例：应判高风险 ===');
// 前收6.49 开盘6.84(高开5.4%) 分时首根09:35即涨停7.14 分位假设70%
const dsQ = { price: 7.14, prevClose: 6.49, open: 6.84, chg: 10.02 };
const dsInd = { pos60: 72 };
const dsMinute = [{ time: '0935', price: 7.14, cumVol: 61225, cumAmt: 0 }];
// 注入分时
Eng.state.minute['002908'] = dsMinute;
const dsRisk = Eng.sealRisk({ code: '002908', name: '德生科技' }, dsQ, dsInd);
console.log('  德生风险:', JSON.stringify(dsRisk));
ok(dsRisk.level === 'high', '德生12/15高开秒板→高风险');
ok(dsRisk.score >= 60, '德生评分≥60（实际' + dsRisk.score + '）');
ok(dsRisk.factors.some(f => f.indexOf('高开') >= 0), '识别出高开透支因子');
ok(dsRisk.factors.some(f => f.indexOf('秒板') >= 0), '识别出秒板因子');
ok(dsRisk.minsFromOpen === 5, '触板速度=开盘后5分钟（09:35）');

console.log('=== 2. 低位从容封板：应判低风险 ===');
// 前收10 开盘10.1(微高开1%) 10:10才封板 分位15%
const lowQ = { price: 11.0, prevClose: 10.0, open: 10.1, chg: 10 };
const lowInd = { pos60: 15 };
Eng.state.minute['000001'] = [{ time: '1010', price: 11.0, cumVol: 100, cumAmt: 0 }];
const lowRisk = Eng.sealRisk({ code: '000001', name: '低位股' }, lowQ, lowInd);
console.log('  低位风险:', JSON.stringify(lowRisk));
ok(lowRisk.level === 'low', '低位从容封板→低风险');
ok(lowRisk.score < 35, '低位评分<35（实际' + lowRisk.score + '）');

console.log('=== 3. 中风险场景 ===');
const midQ = { price: 11.0, prevClose: 10.0, open: 10.3, chg: 10 }; // 高开3%
const midInd = { pos60: 55 };
Eng.state.minute['000002'] = [{ time: '0945', price: 11.0, cumVol: 100, cumAmt: 0 }]; // 15分钟封板
const midRisk = Eng.sealRisk({ code: '000002', name: '中位股' }, midQ, midInd);
console.log('  中位风险:', JSON.stringify(midRisk));
ok(midRisk.level === 'medium', '中位15分钟封板→中风险（实际' + midRisk.level + '/' + midRisk.score + '）');

console.log('=== 4. minuteOf 时间解析 ===');
ok(Eng.minuteOf('0935') === 575, '0935 → 575分钟');
ok(Eng.minuteOf('14:20') === 860, '14:20 → 860分钟');
ok(Eng.minuteOf('') === 0, '空串 → 0');

console.log('=== 5. 配置与UI接线 ===');
ok(CFG.thresholds.sealHighOpen === 4 && CFG.thresholds.sealFastMin === 10 && CFG.thresholds.sealPosHigh === 70, '风险模型阈值已配置');
const engSrc = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
ok(/const risk = sealedOK \? sealRisk/.test(engSrc), '触板时调用 sealRisk');
ok(/sealRisk: \(hit\.meta/.test(engSrc), '预警携带 sealRisk');
const uiSrc = fs.readFileSync(path.join(APP, 'ui.js'), 'utf8');
ok(/seal-risk/.test(uiSrc) && /a\.sealRisk/.test(uiSrc), 'UI 显示风险徽标');

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
