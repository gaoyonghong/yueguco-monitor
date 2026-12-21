/* v29 回归测试：点击预警中的板块 → 显示板块内涨幅前十个股 */
const fs = require('fs'), vm = require('vm'), path = require('path');
const APP = path.join(__dirname, '..', 'app');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- DOM stub：能记住 innerHTML / textContent ----
const els = {};
function elStub(id) {
  const cls = new Set();
  return {
    id, textContent: '', innerHTML: '', value: '', style: {}, dataset: {},
    classList: {
      add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c),
      toggle: (c, on) => { if (on === undefined) cls.has(c) ? cls.delete(c) : cls.add(c); else on ? cls.add(c) : cls.delete(c); }
    },
    addEventListener() {}, getAttribute() { return null; }, _cls: cls
  };
}
const document = {
  getElementById: id => (els[id] || (els[id] = elStub(id))),
  querySelectorAll: () => [], createElement: () => elStub('tmp'),
  addEventListener() {}, body: elStub('body')
};
const mkStorage = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; };

// 配置
const cfgSrc = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
const CFGc = vm.createContext({ console, Date, Math, JSON });
vm.runInContext(cfgSrc, CFGc);
const CFG = vm.runInContext('CONFIG', CFGc);

// 板块成分股：涨幅前十（真实形态，按涨幅降序）
const TOPS = [
  { code: '300078', name: '思创智联', chg: 20.02, price: 5.21, marketCap: 6.0e9, volRatio: 3.2, mainNet: 1.2e8 },
  { code: '002609', name: '捷顺科技', chg: 10.03, price: 12.1, marketCap: 7.8e9, volRatio: 2.1, mainNet: 8e7 },
  { code: '002368', name: '太极股份', chg: 10.01, price: 28.3, marketCap: 1.8e10, volRatio: 1.8, mainNet: 1.5e8 },
  { code: '002642', name: '荣联科技', chg: 9.98, price: 9.4, marketCap: 6.2e9, volRatio: 2.6, mainNet: 5e7 },
  { code: '002908', name: '德生科技', chg: 6.35, price: 6.9, marketCap: 2.2e9, volRatio: 1.9, mainNet: 3e7 },
  { code: '600571', name: '信雅达', chg: 5.20, price: 15.2, marketCap: 7.1e9, volRatio: 1.5, mainNet: 2e7 },
  { code: '300536', name: '农尚环境', chg: 4.10, price: 11.0, marketCap: 3.2e9, volRatio: 1.3, mainNet: 1e7 },
  { code: '603421', name: '鼎信通讯', chg: 3.80, price: 8.8, marketCap: 5.7e9, volRatio: 1.2, mainNet: 9e6 },
  { code: '002131', name: '利欧股份', chg: 3.10, price: 3.4, marketCap: 2.3e10, volRatio: 1.1, mainNet: 6e6 },
  { code: '688041', name: '海光信息', chg: 2.90, price: 220.0, marketCap: 5.1e11, volRatio: 1.0, mainNet: 4e6 }
];
let clearCalled = 0;
const API = {
  getDataSource: () => 'east', clearCache: () => { clearCalled++; },
  fetchBoardTopStocks: async () => TOPS
};
const Engine = { state: { rules: {}, thresholds: CFG.thresholds, alerts: [] }, ruleMode: () => 'OR' };
const Detail = { open: () => {} };

const ctx = {
  console, Date, Math, JSON, Object, Array, Promise, Number, String, parseFloat, parseInt, isNaN, isFinite, RegExp, Map, Set,
  setTimeout, clearTimeout, setInterval, clearInterval,
  localStorage: mkStorage(), document, window: { AndroidBridge: null }, CONFIG: CFG,
  API, Engine, Detail, fetch: () => Promise.reject(new Error('no net'))
};
ctx.window = ctx;
vm.createContext(ctx);
const uiSrc = fs.readFileSync(path.join(APP, 'ui.js'), 'utf8');
const UI = vm.runInContext(uiSrc + '\n;UI', ctx);

const boardAlert = {
  id: 'x1', time: '09:35:06', ts: Date.now(), code: 'BK1022', name: 'IT服务Ⅱ',
  level: 'warning', type: 'board_industry', label: '行业板块放量拉升 3.2%', price: 0, chg: 3.2,
  tip: '板块整体涨幅3.2%、主力净流入5.1亿｜最先涨停：思创智联(300078) 09:32:27；核心大市值：海光信息、利欧股份、太极股份',
  boardDetail: {
    firstSeal: { code: '300078', name: '思创智联', firstTime: '09:32:27', boards: 1 },
    cores: [{ name: '海光信息' }, { name: '利欧股份' }, { name: '太极股份' }],
    remark: '最先涨停：思创智联(300078) 09:32:27；核心大市值：海光信息、利欧股份、太极股份'
  }
};

(async () => {
  console.log('=== 1. 板块预警条目带可点击标识 ===');
  Engine.state.alerts = [boardAlert];
  UI.renderAlerts([boardAlert]);
  const html = els['alertFeed'].innerHTML;
  ok(/data-boardcode="BK1022"/.test(html), '板块预警带 data-boardcode');
  ok(/data-boardname="IT服务Ⅱ"/.test(html), '带板块名');
  ok(/data-boardtype="board_industry"/.test(html), '带板块类型');
  ok(/点击查看板块涨幅前十个股/.test(html), '有点击提示');
  ok(/board-alert/.test(html), '有 board-alert 样式类');
  // 个股预警不应被误标
  UI.renderAlerts([{ ...boardAlert, type: 'fast_rise', code: '002908', name: '德生科技' }]);
  ok(!/data-boardcode/.test(els['alertFeed'].innerHTML), '个股预警不带板块标识');

  console.log('=== 2. 点击板块 → 涨幅前十弹层 ===');
  UI.openBoardDetail('BK1022', 'IT服务Ⅱ', { type: 'board_industry', alert: boardAlert });
  await sleep(30);
  ok(els['boardDetailMask'].classList.contains('show'), '弹层已打开');
  ok(els['bdName'].textContent === 'IT服务Ⅱ', '标题为板块名');
  ok(els['bdTag'].textContent === '板块涨幅前十', '标签正确');
  ok(/最先涨停：思创智联 09:32:27/.test(els['bdRemark'].innerHTML), '备注显示最先涨停股');
  ok(/核心大市值：海光信息/.test(els['bdRemark'].innerHTML), '备注显示核心大市值股');
  const list = els['bdList'].innerHTML;
  const rows = (list.match(/class="bd-item"/g) || []).length;
  ok(rows === 10, '展示10只涨幅居前个股(实际' + rows + ')');
  ok(/思创智联/.test(list) && /海光信息/.test(list), '含榜首与末位个股');
  ok(/class="bd-first">首封/.test(list), '最先涨停股打「首封」标');
  ok(/5100.0亿/.test(list), '市值格式化(海光信息5100.0亿)');
  ok(/已展示 <b>10<\/b> 只/.test(els['bdSummary'].innerHTML), '摘要显示数量');
  ok(/bd-chg up/.test(list), '涨幅红涨样式');

  console.log('=== 3. 刷新强制清缓存 ===');
  UI.loadBoardDetail(true);
  await sleep(30);
  ok(clearCalled > 0, '刷新时清 API 缓存');

  console.log('=== 4. 开盘啦题材预警走题材内涨停股 ===');
  const kplAlert = {
    ...boardAlert, code: 'KPL_人工智能', name: '人工智能', type: 'board_kpl',
    kpl: { count: 5, reason: 'DeepSeek发布新模型', topStocks: [
      { code: '300078', name: '思创智联', chg: 20.02 }, { code: '002368', name: '太极股份', chg: 10.01 }
    ] }, boardDetail: null
  };
  clearCalled = 0;
  UI.openBoardDetail('KPL_人工智能', '人工智能', { type: 'board_kpl', alert: kplAlert });
  await sleep(30);
  ok(els['bdTag'].textContent === '题材内涨停股', '题材标签正确');
  ok(/催化：DeepSeek发布新模型/.test(els['bdRemark'].innerHTML), '显示题材催化原因');
  const kl = els['bdList'].innerHTML;
  ok((kl.match(/class="bd-item"/g) || []).length === 2, '展示题材内2只涨停股');
  ok(/来源 开盘啦题材榜/.test(els['bdSummary'].innerHTML), '标注数据来源');
  ok(clearCalled === 0, '题材类型不触发东财缓存清理');
  UI.closeBoardDetail();
  ok(!els['boardDetailMask'].classList.contains('show'), '弹层可关闭');

  console.log('=== 5. 源码与资源接线 ===');
  const mainSrc = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
  const idx = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(APP, 'css.css'), 'utf8');
  const sw = fs.readFileSync(path.join(APP, 'sw.js'), 'utf8');
  ok(/e\.target\.closest\('\[data-boardcode\]'\)/.test(mainSrc), 'main.js 点击委托拦截板块');
  ok(/UI\.openBoardDetail\(code, name, \{ type, alert \}\)/.test(mainSrc), '传递完整 alert 对象');
  ok(/UI\.bindBoardDetail\(\)/.test(mainSrc), '初始化绑定弹层事件');
  ok(/id="boardDetailMask"/.test(idx) && /id="bdList"/.test(idx), 'index.html 含弹层结构');
  ok(/\.bd-item\{/.test(css) && /\.alert-board-hint\{/.test(css), 'css 含板块弹层样式');
  ok(/ygc-monitor-v\d+/.test(sw), 'sw 缓存版本随版本升级');
  ok(/openBoardDetail, closeBoardDetail, loadBoardDetail, bindBoardDetail, bdIsOpen/.test(uiSrc), 'UI 导出新函数');

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();
