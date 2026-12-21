/* v28 回归测试：板块预警备注「最先涨停股 + 3个核心大市值个股」 */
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
    API: {
      setMinuteCacheTtl: () => {}, getDataSource: () => 'east',
      fetchKplReasonDay: () => Promise.resolve([]),
      fetchBoardList: () => Promise.resolve([]),
      fetchKplReasons: () => Promise.resolve({}),
      fetchLimitUpPool: () => Promise.resolve({ date: '', list: [], source: 'none' }),
      fetchBoardTopStocks: () => Promise.resolve([]),
      fetchBoardCoreStocks: () => Promise.resolve([])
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
ok(CFG.thresholds.boardRemarkDetail === 1, '板块备注开关默认开');
ok(CFG.thresholds.boardCoreCapN === 3, '核心股数量默认3');

console.log('=== 2. buildBoardRemark：最先涨停股识别 ===');
const memberCodes = new Set(['002908', '000001', '600519', '300750']);
const ztList = [
  { code: '300750', name: '宁德时代', firstTime: '10:15:30', boards: 1 },
  { code: '002908', name: '德生科技', firstTime: '09:35:06', boards: 1 },
  { code: '000001', name: '平安银行', firstTime: '09:42:10', boards: 2 },
  { code: '999999', name: '板块外', firstTime: '09:30:00', boards: 1 } // 不在成分股，应排除
];
const cores = [
  { code: '300750', name: '宁德时代', marketCap: 1.2e12, chg: 3 },
  { code: '000001', name: '平安银行', marketCap: 3e11, chg: 2 },
  { code: '002908', name: '德生科技', marketCap: 5e9, chg: 10 },
  { code: '600519', name: '贵州茅台', marketCap: 2.2e12, chg: 1 }
];
const d1 = Eng.buildBoardRemark({ code: 'BK1', name: '测试板块' }, memberCodes, ztList, cores, 3);
ok(d1.firstSeal && d1.firstSeal.code === '002908', '最先涨停=德生科技(09:35:06)，非板块外的09:30');
ok(d1.firstSeal.firstTime === '09:35:06', '首封时间正确');
ok(d1.cores.length === 3, '核心股取3只');
ok(d1.cores[0].name === '贵州茅台' && d1.cores[1].name === '宁德时代', '核心股按市值降序(茅台>宁德)');
ok(d1.remark.indexOf('最先涨停：德生科技') >= 0, '备注含最先涨停文案');
ok(d1.remark.indexOf('核心大市值：') >= 0, '备注含核心大市值文案');
ok(d1.remark.indexOf('2.20万亿') >= 0, '市值格式化为万亿(茅台2.20万亿)');

console.log('=== 3. 边界：无涨停/无核心股 ===');
const d2 = Eng.buildBoardRemark({ code: 'BK2', name: '空板块' }, new Set(['000001']), [], [], 3);
ok(d2.firstSeal === null && d2.remark === '', '无数据时备注为空，不报错');
const d3 = Eng.buildBoardRemark({ code: 'BK3', name: '仅首封' }, new Set(['000001']),
  [{ code: '000001', name: '平安银行', firstTime: '--:--:--', boards: 1 }], cores, 3);
ok(d3.firstSeal === null, '首封时间为--:--:--时忽略');

console.log('=== 4. 核心股数量可配置 ===');
const d4 = Eng.buildBoardRemark({ code: 'BK4', name: '测试' }, memberCodes, ztList, cores, 2);
ok(d4.cores.length === 2, '核心股数量参数生效(2只)');

console.log('=== 5. 源码接线 ===');
const engSrc = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
const apiSrc = fs.readFileSync(path.join(APP, 'api.js'), 'utf8');
const cfgSrc2 = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
const uiSrc = fs.readFileSync(path.join(APP, 'ui.js'), 'utf8');
ok(/function buildBoardRemark/.test(engSrc), '引擎含富化函数');
ok(/fetchBoardCoreStocks/.test(apiSrc), 'API含核心市值股接口');
ok(/fields=f12,f14,f2,f3,f20/.test(apiSrc), '成分股接口含市值字段f20');
ok(/boardRemarkDetail/.test(cfgSrc2) && /boardCoreCapN/.test(cfgSrc2), 'config含开关与数量');
ok(/boardRemarkDetail/.test(uiSrc), 'UI阈值页含开关');
ok(/target\.firstSeal = detail\.firstSeal/.test(engSrc), 'scanBoardWatch回填备注到板块对象');
ok(/b\.remark \? '｜' \+ b\.remark/.test(engSrc), '板块预警tip带备注');

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
