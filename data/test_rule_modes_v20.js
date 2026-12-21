/* v20 回归验证：每条监控条件独立 AND/OR 关系 */
const fs = require('fs');
const vm = require('vm');
const APP = 'C:/Users/Administrator/WorkBuddy/spaces/2026_12_08_21-21-44/app';
const CONFIG_SRC = fs.readFileSync(APP + '/config.js', 'utf8');
const ENGINE_SRC = fs.readFileSync(APP + '/engine.js', 'utf8')
  .replace('on, start, stop, tick, toggleRule',
           '__evalStock: evalStock, __evalBoard: evalBoard, on, start, stop, tick, toggleRule');

function boot(saved) {
  const store = {};
  if (saved) store['ygc_monitor_v1'] = JSON.stringify(saved);
  const logs = [], notes = [];
  const sb = {
    console, Date, Math, JSON, isFinite, parseFloat, Number, String, Object, Array, Promise, setTimeout,
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    LOG: { add: e => logs.push(e) },
    Notify: { send: a => notes.push(a) },
    API: {},
    TDX_BLOCKS: { blocks: [{ key: 'YGC', name: '月股池', count: 1, stocks: [{ code: '000001', name: '测试股', mkt: '0' }] }] },
    POOL: []
  };
  vm.createContext(sb);
  vm.runInContext(CONFIG_SRC, sb);
  vm.runInContext(ENGINE_SRC + '\nthis.__E = Engine;', sb);
  const E = sb.__E;
  const S = E.state;
  S.quotes = { '000001': { price: 10.5, prevClose: 10, chg: 5, volRatio: 1.5, amount: 1000, high: 10.5 } };
  S.indicators = { '000001': { pos60: 20, bias: 8, ma20: 10 } };
  S.minute = {};
  S.index = { above: true, up: true, ok: true, ma20: 10, price: 3200, chg: 0.8 };
  const ev = E.__evalStock({ code: '000001', name: '测试股' });
  return { E, S, ev, store, logs, notes };
}

let pass = 0, fail = 0;
function check(cond, label, got) {
  if (cond) { pass++; console.log('  PASS ' + label); }
  else { fail++; console.log('  FAIL ' + label + ' -> ' + JSON.stringify(got)); }
}

console.log('== 默认：每条都是 OR ==');
let t = boot();
const ids = ['market_above_ma20','market_up_05','low_position','bias_under_5','volume_mild','fast_rise','near_limit','sealed_limit','board_sync','board_core_sync'];
check(ids.every(k => t.E.ruleMode(k) === 'OR'), '全部条件默认 OR', ids.map(k => t.E.ruleMode(k)));
check(t.E.state.conditionMode === 'OR', '全局按钮默认 OR', t.E.state.conditionMode);
const hitIds = t.ev.hits.map(h => h.id);
check(hitIds.includes('low_position') && !hitIds.includes('combo_and'), '低开分位命中→独立 low_position，无共振', hitIds);

console.log('== 单条设为 AND：只影响该条 ==');
t.E.setRuleMode('low_position', 'AND');
check(t.E.ruleMode('low_position') === 'AND' && t.E.ruleMode('bias_under_5') === 'OR', '仅 low_position 变 AND，其他保持 OR', ids.map(k => t.E.ruleMode(k)));
let hits = t.E.__evalStock({ code: '000001', name: '测试股' }).hits.map(h => h.id);
check(!hits.includes('low_position') && hits.includes('combo_and'), 'low_position 不再独立报，进入 AND 组并共振', hits);
check(t.E.state.conditionMode === 'OR', '逐条改 AND 不会把全局按钮变蓝（混合状态）', t.E.state.conditionMode);

console.log('== AND 组需全部满足 ==');
t.S.indicators['000001'].bias = 8; // > biasMax(5)，bias 不命中且它是 OR
t.E.setRuleMode('bias_under_5', 'AND');
hits = t.E.__evalStock({ code: '000001', name: '测试股' }).hits.map(h => h.id);
check(!hits.includes('combo_and'), 'AND 组内 bias 不满足 → 不共振', hits);
t.S.indicators['000001'].bias = 2;
hits = t.E.__evalStock({ code: '000001', name: '测试股' }).hits.map(h => h.id);
check(hits.includes('combo_and'), 'AND 组两条都满足 → 共振', hits);

console.log('== 全局按钮批量切换 ==');
t.E.setAllRuleModes('AND');
check(ids.every(k => t.E.ruleMode(k) === 'AND') && t.E.state.conditionMode === 'AND', '一键全设 AND，全局变蓝', t.E.state.conditionMode);
t.E.setAllRuleModes('OR');
check(ids.every(k => t.E.ruleMode(k) === 'OR') && t.E.state.conditionMode === 'OR', '再点一键回到全 OR', t.E.state.conditionMode);

console.log('== 旧配置兼容 ==');
t = boot({ conditionMode: 'AND' });
check(ids.every(k => t.E.ruleMode(k) === 'AND'), '旧版全局 AND 配置自动继承到每条', ids.map(k => t.E.ruleMode(k)));
t = boot({ conditionMode: 'OR', ruleModes: { low_position: 'AND' } });
check(t.E.ruleMode('low_position') === 'AND' && t.E.ruleMode('fast_rise') === 'OR', '新版逐条配置正确读取', {
  low: t.E.ruleMode('low_position'), fast: t.E.ruleMode('fast_rise') });

console.log('== 持久化 ==');
t = boot();
t.E.setRuleMode('fast_rise', 'AND');
const raw = JSON.parse(t.store['ygc_monitor_v1']);
check(raw.ruleModes && raw.ruleModes.fast_rise === 'AND', '逐条 AND/OR 写入 localStorage', raw.ruleModes);

console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
