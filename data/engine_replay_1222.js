/* 12-22 真实引擎回放：用 app/engine.js 原代码逐分钟判定，验证本应触发的预警 */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.join(__dirname, '..');
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/minute1_20261222.json'), 'utf8'));
const quotes1222 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/quotes_1222.json'), 'utf8'));
const Q = Object.fromEntries(quotes1222.map(x => [x.code, x]));

const store = {};
const sb = {
  console, Date, Math, JSON, Object, Array, String, Number, Boolean, isFinite, parseFloat, parseInt,
  setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
  encodeURIComponent, Promise, RegExp, Error,
  localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
  fetch: async () => ({ ok: false, status: 0, text: async () => '' })
};
sb.window = sb; sb.globalThis = sb;
vm.createContext(sb);
for (const f of ['config.js', 'api.js', 'engine.js']) {
  let src = fs.readFileSync(path.join(ROOT, 'app', f), 'utf8');
  if (f === 'engine.js') {
    // 仅在回放内存中暴露内部函数，不改源文件
    src = src.replace(/return \{\s*\n\s*on, start, stop,/, 'return {\n    evalStock, emitAlert,\n    on, start, stop,');
  }
  vm.runInContext(src + '\n' + (f === 'engine.js' ? '\nthis.__Engine = Engine;\n' : ''), sb, { filename: f });
}
const Engine = sb.__Engine, evalStock = Engine.evalStock;
const alerts = [];
Engine.on('alert', a => alerts.push(a));
Engine.state.running = true;
Engine.state.thresholds.cooldown = 30; // 与线上一致：同类30分钟冷却
const seen = {};
const logHit = (t, code, name, h) => {
  const key = code + '_' + h.id;
  if (seen[key]) return;
  seen[key] = 1;
  const blocked = Engine.buyFilterBlocked(code, h.id);
  console.log(t + ' ' + code + ' ' + name + ' | ' + h.id + ' | ' + h.label + (blocked ? ' [买入过滤拦截]' : ''));
};

const targets = {
  '002366': { name: '融发核电', prev: Q['002366'].prev, limit: 5.47 },
  '603719': { name: '良品铺子', prev: Q['603719'].prev, limit: 10.13 },
  '603712': { name: '七一二', prev: Q['603712'].prev, limit: 13.82 }
};

for (const [code, cfg] of Object.entries(targets)) {
  const pts = raw.data[code].tx.filter(p => p.time <= '15:00');
  const minuteMap = {};
  for (let i = 0; i < pts.length; i++) {
    // 构造截至当前分钟的 S.minute
    minuteMap[code] = pts.slice(0, i + 1);
    Engine.state.minute = minuteMap;
    const p = pts[i];
    const chg = (p.price - cfg.prev) / cfg.prev * 100;
    Engine.state.quotes = {
      [code]: { code, name: cfg.name, price: p.price, prevClose: cfg.prev, chg,
                speed: 0, volRatio: 1.5, amount: p.cumAmt, volume: p.cumVol }
    };
    Engine.state.sealRiskState = {};
    const ev = evalStock({ code, name: cfg.name, secid: (code[0] === '6' ? '1.' : '0.') + code, mkt: code[0] === '6' ? '1' : '0' });
    if (ev) ev.hits.forEach(h => { if (h.level !== 'info') logHit(p.time, code, cfg.name, h); });
  }
}
console.log('\n全量评估应触发预警种类数', Object.keys(seen).length);
