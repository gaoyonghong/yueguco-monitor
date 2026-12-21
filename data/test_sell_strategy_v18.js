/* 卖出策略 v18 回归验证：三档峰值回落止盈 + 阈值可手动改 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const APP = 'C:/Users/Administrator/WorkBuddy/spaces/2026_12_08_21-21-44/app';
const CONFIG_SRC = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
const SELL_SRC = fs.readFileSync(path.join(APP, 'sellmonitor.js'), 'utf8');

const base = (code, name, firstTime) => ({ code, name, rank: 1, buy: 10, buyDate: '20261216', firstTime });

function runCase(item, quote, ctx, thresholds) {
  const store = {}, exits = [], notes = [];
  const th = Object.assign({ trailLowFall: 1, trailMidFall: 0.5, trailHighFall: 1 }, thresholds || {});
  const sb = {
    console, Date, Math, JSON, isFinite, parseFloat, Number, String, Object, Array,
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    LOG: { add: () => {} },
    Notify: { send: a => notes.push(a) },
    Record: {
      all: () => [{ date: '20261216', items: [item] }],
      applyStrategyExit: (d, c, e) => { exits.push({ d, c, e }); return true; }
    },
    Engine: { state: { thresholds: th, quotes: {} } }
  };
  vm.createContext(sb);
  vm.runInContext(CONFIG_SRC, sb);
  vm.runInContext(SELL_SRC + '\nthis.__SM = SellMonitor;', sb);
  const SM = sb.__SM;
  const c = Object.assign({ nowMin: 1000, indexAbove: false, boardLian: {} }, ctx || {});
  // 第一轮建立当日峰值，第二轮回落到目标价
  SM.check({ [item.code]: Object.assign({}, quote, { price: quote.high }) }, c);
  SM.check({ [item.code]: quote }, c);
  const row = SM.view().rows[0];
  return { sigs: row.signals.map(s => s.sig), exit: exits[0] || null, notes: notes.length, row };
}

let pass = 0, fail = 0;
function check(cond, label, got) {
  if (cond) { pass++; console.log('  PASS ' + label); }
  else { fail++; console.log('  FAIL ' + label + ' -> ' + JSON.stringify(got)); }
}

console.log('== 默认阈值：低开/高开未博连板 1%，平开 0.5% ==');
let r = runCase(base('000001', '低开股', '09:31'),
  { price: 9.70, prevClose: 10, open: 9.80, high: 9.90, chg: -3 });
check(r.row.bucket === 'low' && r.sigs.includes('trail_low'), '低开-2%峰值回落2.02% → trail_low', r);
check(r.exit && r.exit.e.sig === 'trail_low' && r.exit.e.price === 9.70, '低开信号回写结算记录', r.exit);
check(r.row.bucketName === '低开移动止盈' && r.row.trailThr === 1, '低开档视图阈值回显1%', r.row);

r = runCase(base('000002', '平开股', '09:33'),
  { price: 10.44, prevClose: 10, open: 10.20, high: 10.50, chg: 4.4 });
check(r.row.bucket === 'mid' && r.sigs.includes('trail_stop'), '平开+2%峰值回落0.57% → trail_stop', r);
check(!r.sigs.includes('trail_low') && !r.sigs.includes('trail_high'), '平开不误触发低/高开档', r.sigs);

r = runCase(base('000003', '高开股', '09:31'),
  { price: 10.88, prevClose: 10, open: 10.70, high: 11.00, chg: 8.8 });
check(r.row.bucket === 'high' && r.sigs.includes('trail_high'), '高开+7%不满足连板、回落1.09% → trail_high', r);
check(!r.sigs.includes('high_auction'), '高开不再触发旧的 high_auction', r.sigs);
check(r.exit && r.exit.e.sig === 'trail_high', '高开回落信号回写结算记录', r.exit);

r = runCase(base('000004', '高开可博连板', '09:30'),
  { price: 10.88, prevClose: 10, open: 10.70, high: 11.00, chg: 8.8 },
  { indexAbove: true, boardLian: { '000004': true } });
check(!r.sigs.includes('trail_high'), '高开且三条件齐 → 不触发回落止盈', r.sigs);
check(r.sigs.includes('lian_start'), '高开且三条件齐 → 触发 lian_start', r.sigs);

console.log('== 阈值手动改写生效 ==');
r = runCase(base('000009', '低开高阈值', '09:31'),
  { price: 9.70, prevClose: 10, open: 9.80, high: 9.90, chg: -3 }, {}, { trailLowFall: 3 });
check(!r.sigs.includes('trail_low'), '低开阈值改为3% → 2.02%回落不触发', r.sigs);
check(r.row.trailThr === 3, '低开阈值视图回显3%', r.row.trailThr);

r = runCase(base('000010', '高开高阈值', '09:31'),
  { price: 10.88, prevClose: 10, open: 10.70, high: 11.00, chg: 8.8 }, {}, { trailHighFall: 2 });
check(!r.sigs.includes('trail_high'), '高开阈值改为2% → 1.09%回落不触发', r.sigs);
check(r.row.trailThr === 2, '高开阈值视图回显2%', r.row.trailThr);

r = runCase(base('000011', '平开高阈值', '09:31'),
  { price: 10.44, prevClose: 10, open: 10.20, high: 10.50, chg: 4.4 }, {}, { trailMidFall: 0.8 });
check(!r.sigs.includes('trail_stop'), '平开阈值改为0.8% → 0.57%回落不触发', r.sigs);
check(r.row.trailThr === 0.8, '平开阈值视图回显0.8%', r.row.trailThr);

console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
