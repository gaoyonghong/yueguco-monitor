/* v30 回归测试：板块联动添加「联动核心个股」 */
const fs = require('fs'), vm = require('vm'), path = require('path');
const APP = path.join(__dirname, '..', 'app');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mkStorage = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; };

const cfgSrc = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
const CFGc = vm.createContext({ console, Date, Math, JSON });
vm.runInContext(cfgSrc, CFGc);
const CFG = vm.runInContext('CONFIG', CFGc);
const engSrc = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
const uiSrc = fs.readFileSync(path.join(APP, 'ui.js'), 'utf8');
const cssSrc = fs.readFileSync(path.join(APP, 'css.css'), 'utf8');
const idxSrc = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
const swSrc = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');

// 板块成分股涨幅榜（真实形态，含涨幅/量比/市值/主力净流入）
const TOPS = [
  { code: '300078', name: '思创智联', chg: 20.02, price: 5.21, marketCap: 6.0e9, volRatio: 3.2, mainNet: 1.2e8 },
  { code: '002609', name: '捷顺科技', chg: 10.03, price: 12.1, marketCap: 7.8e9, volRatio: 2.1, mainNet: 8e7 },
  { code: '002368', name: '太极股份', chg: 10.01, price: 28.3, marketCap: 1.8e10, volRatio: 1.8, mainNet: 1.5e8 },
  { code: '002642', name: '荣联科技', chg: 9.98, price: 9.4, marketCap: 6.2e9, volRatio: 2.6, mainNet: 5e7 },
  { code: '002908', name: '德生科技', chg: 6.35, price: 6.9, marketCap: 2.2e9, volRatio: 1.9, mainNet: 3e7 },
  { code: '600571', name: '信雅达', chg: 5.20, price: 15.2, marketCap: 7.1e9, volRatio: 1.5, mainNet: 2e7 },
  { code: '300536', name: '农尚环境', chg: 4.10, price: 11.0, marketCap: 3.2e9, volRatio: 1.3, mainNet: 1e7 },
  { code: '688041', name: '海光信息', chg: 2.90, price: 220.0, marketCap: 5.1e11, volRatio: 1.0, mainNet: 4e6 }
];

function loadEngine(exports /* bool */) {
  let src = engSrc;
  if (exports) src = src.replace('loadDailyAll, loadIndexMA, snapshot, sealRisk,',
    'evalBoard, emitAlert, tipFor, loadDailyAll, loadIndexMA, snapshot, sealRisk,');
  const ctx = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON, localStorage: mkStorage(),
    CONFIG: CFG,
    API: {
      setMinuteCacheTtl: () => {}, getDataSource: () => 'east',
      fetchKplReasonDay: () => Promise.resolve([]), fetchBoardList: () => Promise.resolve([]),
      fetchKplReasons: () => Promise.resolve({}),
      fetchLimitUpPool: () => Promise.resolve({ date: '', list: [], source: 'none' }),
      fetchBoardTopStocks: () => Promise.resolve([]), fetchBoardCoreStocks: () => Promise.resolve([])
    },
    POOL: [{ code: '002908', name: '德生科技', mkt: '0' }], TDX_BLOCKS: { blocks: [] },
    SellMonitor: { enabled: () => false, check: () => {} }, Notify: undefined,
    fetch: () => Promise.reject(new Error('no net'))
  });
  vm.createContext(ctx);
  return { Eng: vm.runInContext(src + '\n;Engine', ctx), ctx };
}
const { Eng } = loadEngine(true);

console.log('=== 1. 配置与纯函数 buildLinkedCores ===');
ok(CFG.thresholds.boardLinkedCore === 1, '联动核心开关默认开');
ok(CFG.thresholds.boardLinkedCoreN === 5, '联动核心展示数量默认5');
const lc = Eng.buildLinkedCores(TOPS, CFG.thresholds, 5);
ok(lc.list.length === 5, '按涨幅≥1.5%且量比≥1.5过滤，取前5');
ok(lc.list[0].code === '300078' && lc.list[0].chg === 20.02, '按涨幅降序，第一为思创智联');
ok(!lc.list.some(x => x.code === '688041'), '低量比大市值股(海光信息1.0)不算联动核心');
ok(!lc.list.some(x => x.code === '300536'), '量比1.3未达阈值不算联动核心');
ok(/思创智联\(300078\) \+20\.0% 量比3\.2/.test(lc.text), '摘要带名称/代码/涨幅/量比');
ok(Eng.buildLinkedCores([], CFG.thresholds, 5).list.length === 0, '空数据不报错');
ok(Eng.buildLinkedCores(TOPS, CFG.thresholds, 2).list.length === 2, '展示数量上限生效');

console.log('=== 2. evalBoard 板块联动信号注入联动核心 ===');
Eng.state.pickedBoard = { '002908': { code: 'BK1022', name: 'IT服务Ⅱ', src: 'reason', reason: { theme: 'IT服务' } } };
Eng.state.boardQuotes = { BK1022: { name: 'IT服务Ⅱ', chg: 3.2, mainNet: 5.1e8, top: TOPS } };
const hits = Eng.evalBoard({ code: '002908', name: '德生科技', mkt: '0' }) || [];
ok(hits.some(h => h.id === 'board_sync'), '板块共振信号命中');
ok(hits.some(h => h.id === 'board_core_sync'), '核心股同步拉升信号命中');
ok(hits.every(h => Array.isArray(h.meta.linkedCores) && h.meta.linkedCores.length === 5), '所有板块联动信号均带联动核心');
ok(hits.find(h => h.id === 'board_core_sync').meta.linkedCores[0].name === '思创智联', '联动核心名单正确');

console.log('=== 3. emitAlert 预警条目带联动核心与 tip 摘要 ===');
Eng.state.alerts.length = 0;
Eng.emitAlert({ stock: { code: '002908', name: '德生科技' }, quote: { price: 7.02, chg: 8.1 }, ind: { pos60: 55, bias: 3 }, rise: {}, hits: [] },
  hits.find(h => h.id === 'board_core_sync'));
const a = Eng.state.alerts[0];
ok(!!a, '预警已生成');
ok(a && a.linkedCores && a.linkedCores.length === 5, 'alert.linkedCores 已挂载');
ok(a && /联动核心：思创智联 \+20\.0%\(量比3\.2\)/.test(a.tip), 'tip 附联动核心摘要');

console.log('=== 4. 开关关闭时不产出联动核心 ===');
Eng.state.thresholds.boardLinkedCore = 0;
const hitsOff = Eng.evalBoard({ code: '002908', name: '德生科技', mkt: '0' }) || [];
ok(hitsOff.every(h => h.meta.linkedCores.length === 0), '开关=0 时 meta 为空数组');
Eng.state.thresholds.boardLinkedCore = 1;

console.log('=== 5. 引擎/源码接线 ===');
ok(/linkedCores: linkedCores\.length \? linkedCores : null/.test(engSrc), 'emitAlert 写入 alert 字段');
ok(/target\.linkedCores = linked\.list/.test(engSrc), 'scanBoardWatch 板块级富化写入 linkedCores');
ok(/linkedCores: b\.linkedCores && b\.linkedCores\.length/.test(engSrc), '板块级预警挂载联动核心');
ok(/'联动核心：' \+ linked\.text/.test(engSrc), '板块备注含联动核心文本');
ok(/boardLinkedCore/.test(uiSrc) && /boardLinkedCoreN/.test(uiSrc), '设置页含两个阈值项');
ok(/联动核心个股/.test(idxSrc), '板块页提示文案已更新');
ok(/ygc-monitor-v\d+/.test(swSrc), 'sw 缓存版本随版本升级');

(async () => {
// ---- UI 测试：DOM stub ----
const els = {};
function elStub(id) {
  const cls = new Set();
  return {
    id, textContent: '', innerHTML: '', value: '', style: {}, dataset: {},
    classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c),
      toggle: (c, on) => { if (on === undefined) cls.has(c) ? cls.delete(c) : cls.add(c); else on ? cls.add(c) : cls.delete(c); } },
    addEventListener() {}, getAttribute() { return null; }, _cls: cls
  };
}
const document = {
  getElementById: id => (els[id] || (els[id] = elStub(id))),
  querySelectorAll: () => [], createElement: () => elStub('tmp'),
  addEventListener() {}, body: elStub('body')
};
const LINKED = lc.list;
const API = { getDataSource: () => 'east', clearCache: () => {}, fetchBoardTopStocks: async () => TOPS.slice(0, 10) };
const EngineStub = { state: { rules: {}, thresholds: CFG.thresholds, alerts: [] }, ruleMode: () => 'OR' };
const uctx = {
  console, Date, Math, JSON, Object, Array, Promise, Number, String, parseFloat, parseInt, isNaN, isFinite, RegExp, Map, Set,
  setTimeout, clearTimeout, setInterval, clearInterval,
  localStorage: mkStorage(), document, window: { AndroidBridge: null }, CONFIG: CFG,
  API, Engine: EngineStub, Detail: { open: () => {} }, fetch: () => Promise.reject(new Error('no net'))
};
uctx.window = uctx;
vm.createContext(uctx);
const UI = vm.runInContext(uiSrc + '\n;UI', uctx);

console.log('=== 6. 预警条目 chips ===');
const linkAlert = {
  id: 'l1', time: '09:40:00', ts: Date.now(), code: '002908', name: '德生科技',
  level: 'warning', type: 'board_core_sync', label: '核心股同步拉升 5只·IT服务Ⅱ',
  price: 7.02, chg: 8.1, linkedCores: LINKED, tip: '板块内多只核心股同步放量拉升'
};
EngineStub.state.alerts = [linkAlert];
UI.renderAlerts([linkAlert]);
const feed = els['alertFeed'].innerHTML;
ok(/alert-linked/.test(feed) && /lk-title">联动核心/.test(feed), '个股联动预警显示联动核心区');
ok(/data-code="300078" data-name="思创智联"/.test(feed), 'chip 可点击带个股代码');
ok(/量比3\.2/.test(feed), 'chip 含量比');
UI.renderAlerts([{ ...linkAlert, type: 'board_industry', code: 'BK1022', name: 'IT服务Ⅱ' }]);
ok(!/alert-linked/.test(els['alertFeed'].innerHTML), '板块级预警不重复显示 chips（备注在tip内）');
UI.renderAlerts([{ ...linkAlert, type: 'fast_rise' }]);
ok(!/3分 NaN/.test(els['alertFeed'].innerHTML), '板块类meta不再显示 NaN 涨速');

console.log('=== 7. 板块监控页列表展示联动核心 ===');
document.getElementById('page-boards').classList.add('active');
UI.renderBoards({ boardWatch: { industry: [
  { code: 'BK1022', name: 'IT服务Ⅱ', chg: 3.2, mainNet: 5.1e8, upCount: 40, downCount: 5,
    firstSeal: { name: '思创智联', firstTime: '09:32:27', boards: 1 },
    cores: [{ name: '海光信息' }], linkedCores: LINKED }
] } });
ok(/联动核心 5只：思创智联/.test(els['boardList'].innerHTML), '列表小字含联动核心');

console.log('=== 8. 板块详情弹层：联动标 + 榜外补展示 ===');
const boardAlert = {
  id: 'b1', time: '09:45:00', ts: Date.now(), code: 'BK1022', name: 'IT服务Ⅱ',
  level: 'warning', type: 'board_industry', label: '行业板块放量拉升 3.2%', price: 0, chg: 3.2,
  linkedCores: LINKED,
  tip: '板块整体涨幅3.2%｜联动核心：思创智联 +20.0% 量比3.2',
  boardDetail: {
    firstSeal: { code: '300078', name: '思创智联', firstTime: '09:32:27', boards: 1 },
    cores: [{ name: '海光信息' }], linkedCores: LINKED,
    remark: '最先涨停：思创智联 09:32:27'
  }
};
UI.openBoardDetail('BK1022', 'IT服务Ⅱ', { type: 'board_industry', alert: boardAlert });
await sleep(30);
ok(/联动核心：思创智联 \+20\.0%/.test(els['bdRemark'].innerHTML), '弹层备注含联动核心');
ok(/联动核心 <b>5<\/b> 只/.test(els['bdSummary'].innerHTML), '摘要统计联动核心数量');
const bdHtml = els['bdList'].innerHTML;
ok(/bd-linked">联动/.test(bdHtml), '榜内联动核心股打「联动」标');
ok(/bd-first">首封/.test(bdHtml), '首封标保留');
// 造一个「联动核心不在涨幅前十」的场景
const extraCore = { code: '002999', name: '榜外联动股', chg: 3.1, volRatio: 2.2, marketCap: 1e9, mainNet: 1e7 };
const alert2 = { ...boardAlert, linkedCores: [extraCore], boardDetail: { ...boardAlert.boardDetail, linkedCores: [extraCore] } };
UI.openBoardDetail('BK1022', 'IT服务Ⅱ', { type: 'board_industry', alert: alert2 });
await sleep(30);
ok(/联动核心个股（涨幅榜外）/.test(els['bdList'].innerHTML), '榜外联动核心单独分组展示');
ok(/data-code="002999" data-name="榜外联动股"/.test(els['bdList'].innerHTML), '榜外联动股可点击');

console.log('=== 9. 样式 ===');
ok(/\.alert-linked\{/.test(cssSrc) && /\.lk-chip\{/.test(cssSrc), '预警 chips 样式存在');
ok(/\.bd-linked\{/.test(cssSrc) && /\.bd-group\{/.test(cssSrc), '弹层联动标/分组样式存在');

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
})();
