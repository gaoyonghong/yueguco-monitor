/* v27 回归测试：秒板新因子(连板/乖离) + 开盘啦异动题材板块监控 */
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

let kplPayload = []; // 可控的开盘啦榜数据
function loadEngine(overrides) {
  const src = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
  const ctx = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON, localStorage: mkStorage(),
    CONFIG: CFG,
    API: {
      setMinuteCacheTtl: () => {}, getDataSource: () => 'east',
      fetchKplReasonDay: () => Promise.resolve(kplPayload),
      fetchBoardList: () => Promise.resolve([]),
      fetchKplReasons: () => Promise.resolve({})
    },
    POOL: [{ code: '002908', name: '德生科技', mkt: '0' }],
    TDX_BLOCKS: { blocks: [] },
    SellMonitor: { enabled: () => false, check: () => {} }, Notify: undefined,
    fetch: () => Promise.reject(new Error('no net'))
  }, overrides || {});
  vm.createContext(ctx);
  return vm.runInContext(src + '\n;Engine', ctx);
}
const Eng = loadEngine();

console.log('=== 1. 配置就绪 ===');
ok(CFG.thresholds.sealRiskFutureB === 1, '新因子开关默认开');
ok(CFG.thresholds.boardKplMin === 3, '题材涨停数阈值默认3');
ok(CFG.thresholds.boardKplFilterBuy === 0, '题材抑制买入默认关');

console.log('=== 2. 新因子：连板/高乖离加分 ===');
// 前收6.49 开盘6.84(高开5.4%) 09:35秒板 → 基础四因子85分
Eng.state.minute['002908'] = [{ time: '0935', price: 7.14, cumVol: 61225, cumAmt: 0 }];
const q = { price: 7.14, prevClose: 6.49, open: 6.84, chg: 10.02 };
const base = Eng.sealRisk({ code: '002908', name: '德生科技' }, q, { pos60: 72, bias: 8 });
console.log('  基础评分', base.score);
// 高乖离单独测
const hiBias = Eng.sealRisk({ code: '002908', name: '德生科技' }, q, { pos60: 72, bias: 20 });
ok(hiBias.score >= base.score + 20, '乖离≥15%加20分（' + base.score + '→' + hiBias.score + '）');
ok(hiBias.factors.some(f => f.indexOf('乖离') >= 0), '乖离因子出现在文案中');
// 开关关闭时无新因子
Eng.state.thresholds.sealRiskFutureB = 0;
const noNew = Eng.sealRisk({ code: '002908', name: '德生科技' }, q, { pos60: 72, bias: 20 });
ok(noNew.score === base.score, '关闭新因子后评分回退到基础分');
Eng.state.thresholds.sealRiskFutureB = 1;

console.log('=== 3. streakUp 连板数 ===');
// 构造连续涨停日线：bar 需 close/high/date
Eng.state.daily['002908'] = [
  { date: '2026-12-11', close: 5.9, high: 6.0 },
  { date: '2026-12-14', close: 6.49, high: 6.49 }, // 涨停
  { date: '2026-12-15', close: 7.14, high: 7.14 }  // 涨停
];
const streak = Eng.streakUp('002908');
console.log('  streak', streak);
ok(streak >= 2, '连续两涨停→连板≥2（实际' + streak + '）');

console.log('=== 4. 开盘啦题材榜接入 ===');
kplPayload = [
  { boardCode: '801115', boardName: '海南', explain: '', stocks: [
    { code: '603069', name: '海汽集团', chg: 9.99, reason: '海南+免税', theme: '海南' },
    { code: '000001', name: 'A', chg: 10, reason: 'r1', theme: 't1' },
    { code: '000002', name: 'B', chg: 10, reason: 'r2', theme: 't2' },
    { code: '000003', name: 'C', chg: 10, reason: 'r3', theme: 't3' }
  ]},
  { boardCode: '801003', boardName: '芯片', explain: '', stocks: [
    { code: '000004', name: 'D', chg: 10, reason: 'r4', theme: '芯片' }
  ]}
];
Eng.scanBoardWatch().then(() => {
  ok(Eng.snapshot().boardWatch.kpl.length === 2, '题材榜载入2个题材');
  const hainan = Eng.snapshot().boardWatch.kpl.find(b => b.name === '海南');
  ok(hainan && hainan.count === 4, '海南题材涨停4只');
  ok(hainan && hainan.reason.indexOf('海南') >= 0, '题材携带涨停原因');
  ok(hainan && hainan.source === 'kpl', '标注来源为开盘啦');

  console.log('=== 5. 源码接线 ===');
  const engSrc = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
  ok(/fetchKplReasonDay\(''\)/.test(engSrc), 'scanBoardWatch 拉开盘啦当日榜');
  ok(/board_kpl/.test(engSrc), '题材板块预警type存在');
  ok(/boardWatch\.kpl/.test(engSrc), 'snapshot 含题材榜');
  const uiSrc = fs.readFileSync(path.join(APP, 'ui.js'), 'utf8');
  ok(/boardType === 'kpl'/.test(uiSrc), 'UI 支持题材榜渲染');
  const htmlSrc = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
  ok(/data-boardtype="kpl"/.test(htmlSrc), '板块页有开盘啦题材标签');

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
}).catch(e => { console.log('scanBoardWatch ERR', e.message); process.exit(1); });
