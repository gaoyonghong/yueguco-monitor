/* 回归测试 v22：候选门槛放宽 + 默认口径/轮询 + 配置迁移 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const APP = path.join(__dirname, '../app');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  PASS', msg); } else { fail++; console.log('  FAIL', msg); } }
function loadConfigWith(saved) {
  const cfgSrc = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
  const c = { console, Math, JSON, Date,
    localStorage: { getItem: () => (saved ? JSON.stringify(saved) : null), setItem: () => {} } };
  vm.createContext(c);
  vm.runInContext(cfgSrc + '\nglobalThis.CONFIG = CONFIG;', c);
  return c.CONFIG;
}

// ---------- 1. config.js 默认值 ----------
console.log('== config.js v22 默认值 ==');
const CFG = loadConfigWith(null);
ok(CFG.riseSource === 'min1', '默认涨速口径 = min1');
ok(CFG.poll.quoteMs === 3000, '默认行情轮询 = 3000ms');
ok(CFG.poll.minuteMs === 1000, '默认分时刷新 = 1000ms（v24 提到1秒）');
ok(CFG.thresholds.rise1 === 1.0, 'rise1 阈值保持 1.0');
ok(CFG.conditionMode === 'OR', '条件关系保持 OR');

// ---------- 2. engine.js 配置迁移（老用户一次性强升 v22） ----------
console.log('== engine.js v22 配置迁移 ==');
function loadEngine(savedQuotes) {
  const cfgSrc = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
  const CONFIG = loadConfigWith(null);
  const src = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
  const store = { data: savedQuotes ? JSON.stringify(savedQuotes) : null };
  const ctx = Object.assign({
    console, setTimeout, clearTimeout, Date, Math, JSON,
    localStorage: { getItem: () => store.data, setItem: (k, v) => { store.data = v; } },
    CONFIG,
    API: { fetchKplReasons: async()=>({}), mapLimit: async(items,n,fn)=>Promise.all(items.map(x=>fn(x).catch(()=>null))),
      fetchStockBoards: async()=>[], fetchBoardQuote: async()=>null, fetchBoardTopStocks: async()=>[],
      fetchMinute: async()=>[], httpGetAsync: async()=>'' },
    POOL: [], TDX_BLOCKS: { blocks: [] }, SellMonitor: { enabled: ()=>false }, Notify: undefined,
  });
  vm.createContext(ctx);
  vm.runInContext(src + '\nglobalThis.ENGINE = Engine;', ctx);
  return { E: ctx.ENGINE, store };
}
// 老用户：存了 min3 / 5s，无 settingsVer → 应被强升
let { E } = loadEngine({ riseSource: 'min3', pollInterval: 5000, settingsVer: 0 });
ok(E.state.riseSource === 'min1', '老用户 riseSource min3 → 强升 min1');
ok(E.state.pollInterval === 3000, '老用户 pollInterval 5000 → 强升 3000');
ok(E.state.settingsVer === 24, '迁移后 settingsVer=24');
// 已迁移用户手动改成 min2 / 8s → 应尊重
({ E } = loadEngine({ riseSource: 'min2', pollInterval: 8000, settingsVer: 22 }));
ok(E.state.riseSource === 'min2', 'v22 用户手动 min2 → 保留');
ok(E.state.pollInterval === 8000, 'v22 用户手动 8s → 保留');

// ---------- 3. 候选门槛放宽（复刻 tick 里的 filter，用今日真实回放数据） ----------
console.log('== 候选门槛放宽：神驰机电脉冲前能否进候选 ==');
const speedGate = 0.5;
function candFilter(q, pos60, lowPos, newRule) {
  const lowOK = pos60 < lowPos;
  if (newRule) {
    const speedOK = isFinite(q.speed) && q.speed >= Math.max(0.3, speedGate);
    return q.chg > 0.8 || speedOK || (lowOK && q.chg > 0) || q.chg >= 7;
  }
  return q.chg > 1.5 || (lowOK && q.chg > 0) || q.chg >= 7;
}
// 神驰 09:46（脉冲前1分钟）：chg=1.41, pos60=99.8(高位), speed≈0.24
const shenchi_0946 = { chg: 1.41, speed: 0.24 };
ok(!candFilter(shenchi_0946, 99.8, 30, false), '旧规则：神驰09:46 不进候选（漏判根因）');
ok(candFilter(shenchi_0946, 99.8, 30, true), '新规则：神驰09:46 涨幅>0.8 进候选');
// 神驰 09:45：chg=1.17，speed 仍低
const shenchi_0945 = { chg: 1.17, speed: 0.2 };
ok(candFilter(shenchi_0945, 99.8, 30, true), '新规则：神驰09:45 也进候选（更早监测）');
// 纯 speed 通道：高位、涨幅很小但 f22 瞬时涨速高
const spike = { chg: 0.3, speed: 1.2 };
ok(candFilter(spike, 95, 30, true), '新规则：高位+瞬时涨速1.2% 经 speed 通道进候选');
ok(!candFilter(spike, 95, 30, false), '旧规则：该股不进候选');
// 低位股仍然进
ok(candFilter({ chg: 0.2, speed: 0 }, 16, 30, true), '新规则：低位股小幅上涨仍进候选');

// ---------- 4. 分时缓存跟随周期（v24 可配） ----------
console.log('== api.js 分时缓存 ==');
const apiSrc = fs.readFileSync(path.join(APP, 'api.js'), 'utf8');
const cacheDyn = (apiSrc.match(/cached\('m_' \+ sym, minuteCacheTtl/g) || []).length;
const cacheDynThs = (apiSrc.match(/cached\(key, minuteCacheTtl/g) || []).length;
ok(cacheDyn >= 1, '腾讯分时缓存跟随 minuteCacheTtl（可配）');
ok(cacheDynThs >= 1, '同花顺分时缓存跟随 minuteCacheTtl（可配）');
ok(/function setMinuteCacheTtl\(/.test(apiSrc), '存在 setMinuteCacheTtl 配置入口');
ok(!/cached\('m_' \+ sym, 45 \* 1000/.test(apiSrc), '已无 45s 旧缓存');

console.log('\n结果：' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
