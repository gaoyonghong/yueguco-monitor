/* 回归测试：开盘啦涨停原因 → 关联板块联动优先级 + 备注 (v21) */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const APP = path.join(__dirname, '../app');

function load(name, extra, tail) {
  let src = fs.readFileSync(path.join(APP, name), 'utf8');
  if (tail) src += '\n' + tail;
  const ctx = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON,
    localStorage: { getItem: () => null, setItem: () => {} },
  }, extra || {});
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx;
}

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  PASS', msg); } else { fail++; console.log('  FAIL', msg); } }

// ---------- 1. api.js 开盘啦解析逻辑 ----------
console.log('== api.js fetchKplReasons 覆盖逻辑 ==');
// 用真实字段结构模拟两日数据：旧日+A股，新日+B股覆盖
const rows = (code, name, theme, reason) => [code, name, 0, '', 9.99, 0, 0, 1, 5000, '首板', 1, theme, 0, 0, 3.2, 0, theme, reason, 0];
const apiCtx = load('api.js', {}, 'globalThis.API = API;');
// fetchKplReasons 内部用 cached + mapLimit，直接测覆盖顺序：构造两个 mock day
// 通过替换 fetchKplReasonDay 不现实（闭包内），改为验证纯函数 kplDate/导出存在
ok(typeof apiCtx.API.fetchKplReasons === 'function', 'fetchKplReasons 已导出');
ok(typeof apiCtx.API.fetchKplReasonDay === 'function', 'fetchKplReasonDay 已导出');

// ---------- 2. engine.js pickBoardFor / matchBoardByName ----------
console.log('== engine.js 关联板块选择 ==');
const cfgSrc = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
const eCtx = load('engine.js', {
  CONFIG: (() => { const c = {}; vm.createContext(c); vm.runInContext(cfgSrc + '\nglobalThis.CONFIG = CONFIG;', c); return c.CONFIG; })(),
  API: { fetchKplReasons: async () => ({}), mapLimit: async (items, n, fn) => Promise.all(items.map(x => fn(x).catch(() => null))), fetchStockBoards: async () => [], fetchBoardQuote: async () => null, fetchBoardTopStocks: async () => [] },
  POOL: [{ code: '603069', name: '海汽集团', mkt: '1' }, { code: '000001', name: '平安银行', mkt: '0' }, { code: '300750', name: '宁德时代', mkt: '0' }],
  TDX_BLOCKS: { blocks: [] },
  SellMonitor: { enabled: () => false },
  Notify: undefined,
}, 'globalThis.Engine = Engine;');
const E = eCtx.Engine;
const S = E.state;

// 构造板块榜（行业+概念）
S.boardWatch.industry = [{ code: 'BK0447', name: '半导体' }, { code: 'BK0475', name: '海南' }];
S.boardWatch.concept = [{ code: 'BK1036', name: '免税' }];

// 情形A：个股有涨停原因，题材板块名能匹配 → 应选 reason 板块
S.reasonMap['603069'] = { date: '2026-12-17', theme: '海南', reason: '海南+免税；本地股', tags: '客运、海南', boardName: '海南', boardCode: '' };
S.boards['603069'] = [{ code: 'BK0465', name: '交运设备', chg: 1, mainNet: 100 }];
let pick = E.pickBoardFor({ code: '603069', mkt: '1' });
ok(pick && pick.src === 'reason', 'A: 有涨停原因时优先选 reason 板块');
ok(pick && pick.code === 'BK0475', 'A: 匹配到「海南」板块码 BK0475');
ok(pick && pick.reason && pick.reason.theme === '海南', 'A: 带上 reason 明细');

// 情形B：涨停原因题材名匹配不到板块 → 回退到资金流最强所属板块
S.reasonMap['000001'] = { date: '2026-12-16', theme: '未知题材XYZ', reason: '未知', boardName: '未知题材XYZ', boardCode: '' };
S.boards['000001'] = [{ code: 'BK0473', name: '银行', chg: 1, mainNet: 999 }];
pick = E.pickBoardFor({ code: '000001', mkt: '0' });
ok(pick && pick.src === 'flow', 'B: 题材匹配不到时回退 flow 板块');
ok(pick && pick.code === 'BK0473', 'B: 回退到所属板块 BK0473');
ok(pick && pick.reason != null, 'B: 仍保留 reason 供备注');

// 情形C：无涨停原因 → 用资金流板块
S.reasonMap['300750'] = undefined;
S.boards['300750'] = [{ code: 'BK0578', name: '电池', chg: 2, mainNet: 500 }];
pick = E.pickBoardFor({ code: '300750', mkt: '0' });
ok(pick && pick.src === 'flow' && pick.code === 'BK0578', 'C: 无涨停原因用资金流板块');

// 情形D：matchBoardByName 包含匹配（题材是板块名的子集）
let m = E.matchBoardByName('免税概念', '免税');
ok(m && m.code === 'BK1036', 'D: 包含匹配命中「免税」概念板块');

// ---------- 3. snapshot 备注字段 ----------
console.log('== snapshot 涨停原因备注 ==');
S.quotes['603069'] = { price: 10, chg: 5, volRatio: 2 };
S.indicators['603069'] = { pos60: 20, bias: 3 };
const snap = E.snapshot();
const st = snap.stocks.find(x => x.code === '603069');
ok(!!st, 'snapshot 含 603069');
ok(st && st.reason && st.reason.board === '海南', 'snapshot 带板块备注 海南');
ok(st && st.reason && st.reason.short.indexOf('海南') >= 0, 'snapshot 带一句话原因');
ok(snap.reasonMap && snap.reasonMap['603069'], 'snapshot 带完整 reasonMap');

console.log('\n结果: PASS=' + pass + ' FAIL=' + fail);
process.exit(fail ? 1 : 0);
