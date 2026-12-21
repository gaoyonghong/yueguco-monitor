/* 卖出策略监控回归测试：三档判定 + 去重 + 博弈连板状态机 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const ROOT = 'C:/Users/Administrator/WorkBuddy/spaces/2026_12_08_21-21-44';
const src = fs.readFileSync(path.join(ROOT, 'app/sellmonitor.js'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name); } }

function makeCtx(firstboardDate) {
  const store = {};
  const localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  const alerts = [], logs = [], signals = [];
  const ctx = {
    console, localStorage, Date, Math, JSON, Number, String, Array, Object, RegExp,
    parseFloat, parseInt, isNaN,
    Record: {
      all: () => [{
        date: firstboardDate,
        items: [
          { rank: 1, code: '600001', name: '低开票', firstTime: '09:30', buy: 10.0 },
          { rank: 2, code: '600002', name: '平开票', firstTime: '09:31', buy: 10.0 },
          { rank: 3, code: '600003', name: '高开票', firstTime: '09:32', buy: 10.0 }
        ]
      }]
    },
    Engine: { state: { quotes: {} } },
    Notify: { send: a => alerts.push(a) },
    LOG: { add: e => logs.push(e) },
    __alerts: alerts, __logs: logs, __signals: signals
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const SM = vm.runInContext('SellMonitor', ctx);
  SM.on('signal', a => signals.push(a));
  return { SM, ctx, alerts, logs, signals };
}

// 构造行情：prevClose=10, 开盘价按 openChg, 现价 price, 当日高 high
function quote(openChg, price, high) {
  const prevClose = 10;
  return {
    prevClose, open: +(prevClose * (1 + openChg / 100)).toFixed(2),
    price, high: high || price, chg: +((price - prevClose) / prevClose * 100).toFixed(2)
  };
}

console.log('=== ① 低开<0 移动止盈（峰值回落≥1%）===');
{
  const { SM, ctx } = makeCtx('20261210');
  ctx.Engine.state.quotes = {
    // 低开：峰值9.85→现价9.75，回落 (9.85-9.75)/9.85≈1.02% ≥1% 触发 trail_low
    '600001': quote(-2.5, 9.75, 9.85),
    '600002': quote(1.0, 10.10),   // 平开：无回落
    '600003': quote(8.0, 10.80)    // 高开：无回落
  };
  SM.check(ctx.Engine.state.quotes, { nowMin: 1000, indexAbove: false });
  const lowAlerts = ctx.__alerts.filter(a => a.code === '600001');
  ok('低开票回落触发移动止盈信号', lowAlerts.some(a => a.type === 'sell_trail_low'));
  ok('低开信号级别=critical', lowAlerts.some(a => a.level === 'critical'));
  ok('平开票未触发低开移动止盈（走移动止盈档）', !ctx.__alerts.some(a => a.code === '600002' && a.type === 'sell_trail_low'));
  ok('高开票未触发低开移动止盈（走博弈连板档）', !ctx.__alerts.some(a => a.code === '600003' && a.type === 'sell_trail_low'));
  ok('每笔触发都有日志', ctx.__alerts.length <= ctx.__logs.filter(l => l.type === 'alert').length + 1);
}

console.log('=== ② 平开0~6% 移动止盈回落0.5% ===');
{
  const { SM, ctx } = makeCtx('20261210');
  const q1 = quote(2.0, 10.30, 10.30);   // 峰值10.30
  ctx.Engine.state.quotes = { '600002': q1 };
  SM.check(ctx.Engine.state.quotes, { nowMin: 1000, indexAbove: false });
  ok('平开未回落时不触发止盈', !ctx.__alerts.some(a => a.code === '600002' && a.type === 'sell_trail_stop'));
  // 回落到 10.24：从10.30回落 (10.30-10.24)/10.30=0.58% ≥0.5%
  ctx.Engine.state.quotes = { '600002': quote(2.0, 10.24, 10.30) };
  SM.check(ctx.Engine.state.quotes, { nowMin: 1005, indexAbove: false });
  ok('回落≥0.5%触发止盈卖出', ctx.__alerts.some(a => a.code === '600002' && a.type === 'sell_trail_stop'));
  // 再次回落不应重复
  const before = ctx.__alerts.filter(a => a.type === 'sell_trail_stop').length;
  ctx.Engine.state.quotes = { '600002': quote(2.0, 10.20, 10.30) };
  SM.check(ctx.Engine.state.quotes, { nowMin: 1010, indexAbove: false });
  const after = ctx.__alerts.filter(a => a.type === 'sell_trail_stop').length;
  ok('同档信号当日去重不重复', before === after);
}

console.log('=== ③ 高开≥6%：默认移动止盈，三条件齐才博连板 ===');
{
  // A. 三条件不全 → 高开移动止盈（回落≥1%即落袋，不再无脑竞价卖）
  const { SM, ctx } = makeCtx('20261210');
  // 高开8%未封板；大盘站上20日线，但板块联动= false → 不满足三条件
  // 峰值10.90→现价10.75，回落 (10.90-10.75)/10.90≈1.38% ≥1% 触发 trail_high
  ctx.Engine.state.quotes = { '600003': quote(8.0, 10.75, 10.90) };
  SM.check(ctx.Engine.state.quotes, { nowMin: 940, indexAbove: true, boardLian: { '600003': false } });
  ok('三条件不全→触发高开移动止盈', ctx.__alerts.some(a => a.code === '600003' && a.type === 'sell_trail_high'));
  ok('高开止盈信号级别=critical', ctx.__alerts.some(a => a.code === '600003' && a.level === 'critical'));
  ok('三条件不全→不触发博弈连板', !ctx.__alerts.some(a => a.code === '600003' && a.type === 'sell_lian_start'));
  ok('高开止盈提示含缺失条件说明', ctx.__alerts.some(a => a.type === 'sell_trail_high' && a.tip && a.tip.indexOf('板块联动') >= 0));
}
{
  // B. 三条件齐（大盘+板块联动+早盘首封09:32）→ 博弈连板状态机
  const { SM, ctx } = makeCtx('20261210'); // 高开票 firstTime=09:32 ≤09:35
  ctx.Engine.state.quotes = { '600003': quote(8.0, 10.85, 10.90) };
  SM.check(ctx.Engine.state.quotes, { nowMin: 940, indexAbove: true, boardLian: { '600003': true } });
  ok('三条件齐→触发可博弈连板提示', ctx.__alerts.some(a => a.code === '600003' && a.type === 'sell_lian_start'));
  ok('连板提示强调控仓', ctx.__alerts.some(a => a.type === 'sell_lian_start' && a.tip && a.tip.indexOf('小仓') >= 0));
  ok('三条件齐→不触发竞价卖', !ctx.__alerts.some(a => a.code === '600003' && a.type === 'sell_high_auction'));
  ok('未封板不触发持有信号', !ctx.__alerts.some(a => a.type === 'sell_sealed_hold'));
  // 封板：现价=11.0=涨停价
  ctx.Engine.state.quotes = { '600003': quote(8.0, 11.0, 11.0) };
  SM.check(ctx.Engine.state.quotes, { nowMin: 945, indexAbove: true, boardLian: { '600003': true } });
  ok('封板触发持有博连板信号', ctx.__alerts.some(a => a.type === 'sell_sealed_hold'));
  // 炸板：回落到10.90
  ctx.Engine.state.quotes = { '600003': quote(8.0, 10.90, 11.0) };
  SM.check(ctx.Engine.state.quotes, { nowMin: 1000, indexAbove: true, boardLian: { '600003': true } });
  ok('炸板触发警示信号', ctx.__alerts.some(a => a.type === 'sell_broken_board'));
  // 尾盘未封板竞价出
  ctx.Engine.state.quotes = { '600003': quote(8.0, 10.60, 11.0) };
  SM.check(ctx.Engine.state.quotes, { nowMin: 1450, indexAbove: true, boardLian: { '600003': true } });
  ok('尾盘未封板触发竞价出', ctx.__alerts.some(a => a.type === 'sell_tail_auction'));
}
{
  // C. 三条件齐但非早盘首封 → 仍走竞价卖
  const { SM, ctx } = makeCtx('20261210');
  // 临时把高开票首封时间改为 10:30（非早盘）
  ctx.Record.all = () => [{ date: '20261210', items: [
    { rank: 3, code: '600003', name: '高开票', firstTime: '10:30', buy: 10.0 }
  ]}];
  // makeCtx 内 SM 已 load，watchList 实时调用 Record.all，故上面覆盖生效
  // 峰值10.90→现价10.75，回落≈1.38% ≥1% 触发 trail_high
  ctx.Engine.state.quotes = { '600003': quote(8.0, 10.75, 10.90) };
  SM.check(ctx.Engine.state.quotes, { nowMin: 1040, indexAbove: true, boardLian: { '600003': true } });
  ok('非早盘首封(10:30)→走高开移动止盈', ctx.__alerts.some(a => a.code === '600003' && a.type === 'sell_trail_high'));
  ok('非早盘首封→不博连板', !ctx.__alerts.some(a => a.code === '600003' && a.type === 'sell_lian_start'));
}

console.log('=== ④ 跨日重置 + 开关 ===');
{
  const { SM, ctx } = makeCtx('20261210');
  // 低开：峰值9.85→现价9.7，回落≈1.52% ≥1% 触发 trail_low
  ctx.Engine.state.quotes = { '600001': quote(-3.0, 9.7, 9.85) };
  SM.check(ctx.Engine.state.quotes, { nowMin: 1000, indexAbove: false });
  ok('首次触发成功', ctx.__alerts.some(a => a.type === 'sell_trail_low'));
  SM.check(ctx.Engine.state.quotes, { nowMin: 1001, indexAbove: false });
  ok('同日重复check不重复触发', ctx.__alerts.filter(a => a.type === 'sell_trail_low').length === 1);
  ok('关闭监控', SM.setEnabled(false) === false);
  const before = ctx.__alerts.length;
  SM.check(ctx.Engine.state.quotes, { nowMin: 1100, indexAbove: false });
  ok('关闭后不再判定', ctx.__alerts.length === before);
  SM.setEnabled(true);
  ok('重新开启监控', SM.enabled() === true);
  const v = SM.view();
  ok('view 返回3行待卖股', v.rows.length === 3);
  ok('view 含档位名称', v.rows.some(r => ['低开移动止盈', '移动止盈', '高开移动止盈', '条件博连板'].indexOf(r.bucketName) >= 0));
}

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
