/* v32 回归测试：分时+日线双维度炸板风险模型接入预警提醒 */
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
  const pool = [
    { code: '000001', name: '低风险股', mkt: '0' }, { code: '000002', name: '高风险股', mkt: '0' },
    { code: '000003', name: '未知板块', mkt: '0' }, { code: '000004', name: '否决股', mkt: '0' },
    { code: '000005', name: '封板股', mkt: '0' }
  ];
  const ctx = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON, localStorage: mkStorage(),
    CONFIG: CFG,
    API: { setMinuteCacheTtl: () => {}, getDataSource: () => 'east' },
    POOL: pool, TDX_BLOCKS: { blocks: [] },
    SellMonitor: { enabled: () => false, check: () => {} }, Notify: undefined,
    fetch: () => Promise.reject(new Error('no net'))
  }, overrides || {});
  vm.createContext(ctx);
  return vm.runInContext(src + '\n;Engine', ctx);
}
const Eng = loadEngine();

/** 构造一块封板分时：sealMin 起持续封在 limit，可注入开板段 */
function sealMinute(code, limit, sealMin, breaks) {
  const pts = [];
  const end = 15 * 60;
  for (let m = 9 * 60 + 35; m <= end; m += 5) {
    let p = limit;
    if (breaks && breaks.some(b => m >= b[0] && m < b[1])) p = limit * 0.99;
    if (m >= sealMin) pts.push({ time: String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0'), price: p, cumVol: 1000 + m, cumAmt: (1000 + m) * limit });
  }
  Eng.state.minute[code] = pts;
}

console.log('=== 1. 配置就绪 ===');
ok(CFG.thresholds.sealRiskV2 === 1, 'V2模型默认开启');
ok(CFG.thresholds.sealRiskExtreme === 80, '极高风险线默认80');
ok(CFG.thresholds.sealProcessAlert === 1, '盘中过程信号默认开启');

console.log('=== 2. V2 打分：分层单调 ===');
const q = { price: 7.14, prevClose: 6.49, open: 6.84, chg: 10.02, volRatio: 2.0 };
Eng.state.index = { above: true, chg: 1.0, price: 3200, ma20: 3100, up: true, ok: true };
// 低风险：低位+低开+板块强共振+大盘走强
Eng.state.pickedBoard = { '000001': { code: 'BK1', name: '芯片' } };
Eng.state.boardQuotes = { BK1: { chg: 4.5, name: '芯片', top: Array.from({length:5},(_,i)=>({code:'x'+i,chg:10})) } };
Eng.state.daily['000001'] = [{ date:'2026-12-17', close:6.49, high:6.49 }];
const low = Eng.sealRiskV2({ code:'000001', name:'低风险股' }, { price:11, prevClose:10, open:9.9, chg:10, volRatio:1.5 }, { pos60:20, bias:2 });
// 高风险：高位+大幅高开+板块无涨停+乖离大+大盘破线
Eng.state.pickedBoard['000002'] = { code:'BK2', name:'孤板' };
Eng.state.boardQuotes.BK2 = { chg:-0.5, name:'孤板', top:[{code:'y',chg:2}] };
Eng.state.index.above = false; Eng.state.index.chg = -0.5;
const high = Eng.sealRiskV2({ code:'000002', name:'高风险股' }, { price:11, prevClose:10, open:10.8, chg:10, volRatio:4.5 }, { pos60:90, bias:18 });
console.log('  低风险分', low.score, low.level, '高风险分', high.score, high.level);
ok(low.score < 40 && low.level === 'low', '低位强共振股判低风险');
ok(high.score >= 60 && (high.level === 'high' || high.level === 'extreme'), '高位孤板高开股判高/极高风险');
ok(high.score > low.score + 30, '风险分单调区分明显');
ok(high.detail.some(d => d.name === '板块无涨停共振' && d.pts === 25), '板块涨停0家+25');
ok(high.detail.some(d => d.name === '60日分位极高'), '60日分位极高因子命中');
ok(high.detail.some(d => d.name === '20日乖离过大'), '乖离过大因子命中');
ok(high.detail.some(d => d.name === '大盘破20日线'), '大盘破线因子命中');

console.log('=== 3. 板块数据未知时不误判 ===');
Eng.state.pickedBoard['000003'] = { code:'BK9', name:'未加载' };
delete Eng.state.boardQuotes.BK9;
const unknown = Eng.sealRiskV2({ code:'000003', name:'未知板块' }, { price:11, prevClose:10, open:10, chg:10, volRatio:1.5 }, { pos60:50, bias:3 });
ok(unknown.boardZtKnown === false, '板块数据未知被标记');
ok(!unknown.detail.some(d => d.name === '板块无涨停共振'), '板块未知时不加无涨停共振分');

console.log('=== 4. 买入过滤：high/extreme/板块0家 ===');
Eng.state.sealRiskState['000002'] = high;
ok(Eng.buyFilterBlocked('000002', 'fast_rise') === true, '高风险拦截买入提醒');
ok(Eng.buyFilterBlocked('000002', 'sealed_limit') === false, '风险提醒本身不被拦截');
Eng.state.sealRiskState['000001'] = low;
ok(Eng.buyFilterBlocked('000001', 'fast_rise') === false, '低风险放行');
// 中风险但板块0家→一票否决
const veto = Object.assign({}, low, { level:'medium', model:'v32', boardZtKnown:true, boardZt:0 });
Eng.state.sealRiskState['000004'] = veto;
ok(Eng.buyFilterBlocked('000004', 'fast_rise') === true, '中风险+板块涨停0家一票否决');
Eng.setThreshold('sealRiskFilterBuy', 0);
ok(Eng.buyFilterBlocked('000002', 'fast_rise') === false, '关闭过滤后全部放行');
Eng.setThreshold('sealRiskFilterBuy', 1);

console.log('=== 5. 盘中过程信号：开板/守板占比 ===');
Eng.state.daily['000005'] = [{ date:'2026-12-17', close:7.14, high:7.14 }];
Eng.state.quotes['000005'] = { price:7.14, prevClose:6.49, open:6.84, chg:10.02, volRatio:2 };
Eng.state.pickedBoard['000005'] = { code:'BK1', name:'芯片' };
sealMinute('000005', 7.14, 9*60+35, [[9*60+45, 9*60+55]]); // 开板一次10分钟
const sig = Eng.sealProcessSignal('000005');
console.log('  process', JSON.stringify(sig));
ok(sig && sig.breaks >= 1, '识别到开板1次');
ok(sig && sig.holdRatio < 100, '守板占比<100%');
// 全程封稳→无信号
sealMinute('000005', 7.14, 9*60+35, []);
const sig2 = Eng.sealProcessSignal('000005');
ok(sig2 === null, '全程封稳无撤离信号');

console.log('=== 6. 接线检查 ===');
const engSrc = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
ok(/function sealRiskV2/.test(engSrc), '引擎含V2打分函数');
ok(/t\.sealRiskV2 !== 0/.test(engSrc), 'evalStock 按开关切换V2');
ok(/checkSealProcess\(\)/.test(engSrc), 'tick 调用过程信号巡检');
ok(/rs\.model === 'v32' && rs\.boardZtKnown/.test(engSrc), '买入过滤含板块0家否决');
ok(/if \(sealedOK && risk\) S\.sealRiskState\[s\.code\] = risk; else delete S\.sealRiskState\[s\.code\]/.test(engSrc), '旧风险状态维护正则保留');
const uiSrc = fs.readFileSync(path.join(APP, 'ui.js'), 'utf8');
ok(/sealRiskV2/.test(uiSrc) && /sealRiskExtreme/.test(uiSrc) && /sealProcessAlert/.test(uiSrc), '设置页暴露V2三项开关');
ok(/sealRiskV2/.test(fs.readFileSync(path.join(APP, 'config.js'), 'utf8')), 'config 含V2开关');

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
