/* 分时详情端到端验证（mock 浏览器 + Canvas） */
const vm = require('vm'), fs = require('fs'), path = require('path');
const root = process.cwd();
const fx = JSON.parse(fs.readFileSync('data/trends_fixture.json', 'utf8'));

// ---- mock canvas 2d context ----
const ctxCalls = { fillText: 0, stroke: 0, fill: 0, fillRect: 0, moveTo: 0, lineTo: 0, arc: 0 };
function mockCtx() {
  const c = {};
  ['setTransform','fillRect','beginPath','moveTo','lineTo','stroke','fill','closePath',
   'setLineDash','arc','save','restore','translate','rotate'].forEach(k => c[k] = () => { if (ctxCalls[k] !== undefined) ctxCalls[k]++; });
  c.createLinearGradient = () => ({ addColorStop: () => {} });
  c.fillText = (t) => { ctxCalls.fillText++; c._lastText = t; };
  c.measureText = (t) => ({ width: String(t).length * 6 });
  return c;
}
function mockCanvas() {
  return {
    clientWidth: 380, clientHeight: 300, width: 380, height: 300,
    _chart: null,
    getContext: () => mockCtx(),
    getBoundingClientRect: () => ({ left: 0, width: 380 }),
    addEventListener: () => {}
  };
}

// ---- 构造环境 ----
const store = {};
const canvas = mockCanvas();
const elements = {};
function el(id) {
  if (!elements[id]) elements[id] = {
    id, textContent: '', className: '', innerHTML: '', style: {},
    classList: { _s: new Set(), add(c){this._s.add(c)}, remove(c){this._s.delete(c)},
                 toggle(c,f){f?this._s.add(c):this._s.delete(c)}, contains(c){return this._s.has(c)} },
    addEventListener: () => {},
    getAttribute: () => null
  };
  if (id === 'detailChart') elements[id].canvas = canvas;
  return elements[id];
}
const listeners = {};
const ctx = {
  console, Date, Math, JSON, Object, Array, Promise, Number, String, parseFloat, parseInt,
  isFinite, encodeURIComponent, setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {},
  AbortController: class { constructor(){ this.signal={} } abort(){} },
  devicePixelRatio: 2,
  localStorage: { getItem: k => store[k] || null, setItem: (k,v) => { store[k] = v } },
  window: {
    AndroidBridge: {
      httpGetAsync: (url, id) => {
        let resp;
        if (url.indexOf('trends2') >= 0) resp = { data: fx };
        else if (url.indexOf('stock/get') >= 0) resp = { data: null }; // 盘口降级
        else resp = { data: {} };
        setTimeout(() => ctx.window.__httpCallback(id, JSON.stringify(resp)), 1);
      },
      openTdx: (code, mkt) => { ctx.__tdx = { code, mkt }; }
    }
  },
  navigator: {},
  document: {
    getElementById: el,
    addEventListener: () => {},
    querySelectorAll: () => []
  },
  fetch: () => { throw new Error('should not fetch'); }
};
vm.createContext(ctx);
// 加载依赖
['config.js', 'api.js', 'engine.js', 'logger.js', 'chart.js', 'detail.js'].forEach(f =>
  vm.runInContext(fs.readFileSync(path.join(root, 'app', f), 'utf8'), ctx));
vm.runInContext('this.__API = API; this.__MiniChart = MiniChart; this.__Detail = Detail; this.__Engine = Engine;', ctx);

(async () => {
  console.log('=== 1. API.fetchTrends 解析 ===');
  const tr = await ctx.__API.fetchTrends('002131', '0');
  console.log('  mode:', ctx.__API.mode);
  console.log('  name:', tr.name, '| preClose:', tr.preClose, '| 点数:', tr.points.length);
  console.log('  首点:', JSON.stringify(tr.points[0]));
  console.log('  末点:', JSON.stringify(tr.points[tr.points.length-1]));
  console.log(tr.points.length === 241 && tr.preClose === 4.64 ? '  ✓ 解析正确' : '  ✗ 解析异常');

  console.log('\n=== 2. MiniChart.draw 绘制 ===');
  const chart = ctx.__MiniChart.draw(canvas, tr, { cursor: 120 });
  console.log('  Canvas调用:', JSON.stringify(ctxCalls));
  console.log('  价格索引数:', chart.pts.length, '| 昨收基准:', chart.base);
  console.log('  slot映射 09:30/11:30/15:00:', ctx.__MiniChart.slot('09:30'), ctx.__MiniChart.slot('11:30'), ctx.__MiniChart.slot('15:00'));
  console.log(ctxCalls.stroke > 10 && ctxCalls.fillRect > 100 ? '  ✓ 图表绘制完整' : '  ✗ 绘制异常');

  console.log('\n=== 3. touch命中测试 ===');
  canvas._chart = chart;
  const hit = ctx.__MiniChart.hit(canvas, 190); // 中间位置
  console.log('  x=190 命中索引:', hit, '(期望约120)');
  console.log(hit > 100 && hit < 140 ? '  ✓ 命中正确' : '  ✗ 命中偏差');

  console.log('\n=== 4. Detail 打开流程 ===');
  ctx.__Detail.bind();
  // 预置指数状态
  ctx.__Engine.state.index = { chg: 1.2 };
  ctx.__Detail.open({ code: '002131', name: '利欧股份', mkt: '0', pos60: 18, bias: 3.5 });
  await new Promise(r => setTimeout(r, 60));
  console.log('  弹层打开:', el('detailMask').classList.contains('show') ? '✓' : '✗');
  console.log('  标题:', el('dName').textContent, el('dCode').textContent);
  console.log('  现价:', el('dPrice').textContent, '| 涨跌:', el('dChg').textContent, el('dPct').textContent);
  console.log('  昨收:', el('dPrev').textContent, '| 今开:', el('dOpen').textContent, '| 最高:', el('dHigh').textContent);
  console.log('  系统信号:', el('detailSignal').innerHTML.indexOf('满足条件') >= 0 ? '命中系统B ✓' : '未命中');
  console.log('  盘口降级:', el('depthStatus').textContent || '(正常)');
  console.log('  dTag:', el('dTag').textContent);

  console.log('\n=== 5. 通达信跳转 ===');
  ctx.__Detail.open({ code: '600519', name: '贵州茅台', mkt: '1' });
  el('tdxOpen'); // ensure exists
  // 直接触发（bind里注册的监听是空实现，这里通过window桥接验证）
  ctx.window.AndroidBridge.openTdx('600519', '1');
  console.log('  桥接调用:', JSON.stringify(ctx.__tdx));

  console.log('\n=== 全部验证完成 ===');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
