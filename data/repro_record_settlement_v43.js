/* 复现 2026-12-23 首板结算记录被写成「竞价卖」的根因
 * 用真实 app/config.js + logger.js + record.js + sellmonitor.js + ui.js 渲染片段
 */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const store = {};
const localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; }
};

// 当日真实分时（腾讯 1 分钟）
const minute = {
  '002366': [
    ['0930',5.45],['0931',5.55],['0932',5.59],['0933',5.60],['0934',5.54],
    ['0935',5.50],['0936',5.57],['0937',5.53],['0938',5.51],['0939',5.52],
    ['0940',5.46],['0941',5.49],['0942',5.48],['0943',5.48],['0944',5.49],['0945',5.44]
  ],
  '603719': [
    ['0930',10.69],['0931',10.88],['0932',11.14],['0933',11.14],['0934',11.14],
    ['0935',10.91],['0936',10.95],['0937',11.14],['0938',11.14],['0939',11.14],
    ['0940',11.14],['0941',11.14],['0942',11.14],['0943',11.14],['0944',11.14],['0945',11.14]
  ]
};
const quotes = {
  '002366': { code:'002366', name:'融发核电', prevClose:5.47, open:5.45, price:5.27, high:5.63, chg:-3.66 },
  '603719': { code:'603719', name:'良品铺子', prevClose:10.13, open:10.69, price:10.73, high:11.14, chg:5.92 }
};
const dailyBars = {
  '002366': [{date:'2026-12-22',open:4.94,close:5.47,high:5.47,low:4.85},{date:'2026-12-23',open:5.45,close:5.27,high:5.63,low:5.25}],
  '603719': [{date:'2026-12-22',open:9.21,close:10.13,high:10.13,low:9.21},{date:'2026-12-23',open:10.69,close:10.73,high:11.14,low:10.54}]
};
const API = {
  fetchDailyOpen: async code => dailyBars[code] || [],
  fetchMinute: async code => (minute[code] || []).map(([t, price]) => ({ time:t, price })),
  today8: () => '20261223'
};

function makeCtx() {
  const delta = new Date(2026,11,23,20,9,0).getTime() - Date.now();
  const sb = { localStorage, console, Math, API, Notify: { send(){} } };
  sb.window = sb;
  sb.__clock = null;
  const BaseDate = Date;
  sb.Date = class extends BaseDate {
    constructor(...a){ super(...(a.length ? a : [sb.__clock || new BaseDate().getTime() + delta])); }
    static now(){ return sb.__clock || new BaseDate().getTime() + delta; }
  };
  sb.__setClock = ts => { sb.__clock = ts; };
  // 预置 12-22 首板前两只（模拟 captureToday 结果，buy=0 待结算回填）
  store['ygc_daily_firstboard_v1'] = JSON.stringify({'20261222':{
    date:'20261222', items:[
      {rank:1,code:'002366',name:'融发核电',firstTime:'09:30:00',buy:0,sell:null,ret:null,status:'待次日'},
      {rank:2,code:'603719',name:'良品铺子',firstTime:'09:35:00',buy:0,sell:null,ret:null,status:'待次日'}
    ]}});
  delete store['ygc_alert_log_v1'];
  delete store['ygc_sell_monitor_v1'];
  vm.createContext(sb);
  for (const f of ['config.js','logger.js','record.js','sellmonitor.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT,'app',f),'utf8'), sb, {filename:f});
  }
  ['CONFIG','LOG','Record','SellMonitor'].forEach(k => { sb[k] = vm.runInContext(k, sb); });
  return sb;
}

function uiLabel(it) { return it.exitMode || '竞价卖'; }

async function scenarioA() {
  console.log('\n=== 场景A：盘中 09:30~09:45 监控运行，收盘后点「结算收益」 ===');
  const sb = makeCtx();
  const day0 = new Date(2026,11,23,9,30,0).getTime();
  for (let m = 0; m < minute['002366'].length; m++) {
    const t = minute['002366'][m][0];
    const hhmm = parseInt(t.slice(0,2),10)*100 + parseInt(t.slice(2,4),10);
    sb.__setClock(day0 + m*60000);
    const q = {};
    for (const code of Object.keys(quotes)) {
      const p = minute[code][m][1];
      q[code] = Object.assign({}, quotes[code], { price:p, high:Math.max(...minute[code].slice(0,m+1).map(x=>x[1])) });
    }
    sb.SellMonitor.check(q, {indexAbove:true, boardLian:{}, nowMin:hhmm});
  }
  const rec = sb.Record.load()['20261222'];
  console.log('盘中信号回写:', JSON.stringify(rec.items.map(it=>({code:it.code,exitSig:it.exitSig,exitMode:it.exitMode,exitPrice:it.exitPrice,ret:it.ret}))));
  const r = await sb.Record.fillReturns();
  console.log('结算结果:', JSON.stringify(rec.items.map(it=>({code:it.code,buy:it.buy,sell:it.sell,ret:it.ret,exitSig:it.exitSig,ui:uiLabel(it)}))));
}

async function scenarioB() {
  console.log('\n=== 场景B：收盘后 20:09 才打开 APP 直接点「结算收益」（盘中监控未运行） ===');
  const sb = makeCtx();
  sb.__setClock(new Date(2026,11,23,20,9,0).getTime());
  // 收盘后 tick 里 SellMonitor.check 会执行，但 isTradeTime=false 不出信号
  sb.SellMonitor.check(quotes, {indexAbove:true, boardLian:{}, nowMin:2009});
  console.log('收盘后 check 信号数:', sb.LOG.get('alert').filter(l=>l.extra && l.extra.sellSignal).length);
  const r = await sb.Record.fillReturns();
  const rec = sb.Record.load()['20261222'];
  console.log('结算结果:', JSON.stringify(rec.items.map(it=>({code:it.code,buy:it.buy,sell:it.sell,ret:it.ret,exitSig:it.exitSig,exitMode:it.exitMode,ui:uiLabel(it)}))));
  console.log('日志:', JSON.stringify(sb.LOG.get('all').map(l=>({t:l.type,m:l.message}))));
}

async function scenarioC() {
  console.log('\n=== 场景C：已被旧版误记为「竞价卖」的记录，新版点结算自动回放校正 ===');
  const sb = makeCtx();
  sb.__setClock(new Date(2026,11,23,20,9,0).getTime());
  const rec = sb.Record.load()['20261222'];
  rec.items[0].buy = 5.47; rec.items[0].sell = 5.45; rec.items[0].ret = -0.37; rec.items[0].status = '已结算';
  rec.items[1].buy = 10.13; rec.items[1].sell = 10.69; rec.items[1].ret = 5.53; rec.items[1].status = '已结算';
  const r = await sb.Record.fillReturns();
  console.log('校正结果:', r, JSON.stringify(rec.items.map(it=>({code:it.code,buy:it.buy,sell:it.sell,ret:it.ret,exitSig:it.exitSig,exitMode:it.exitMode,ui:uiLabel(it)}))));
}

(async () => { await scenarioA(); await scenarioB(); await scenarioC(); })();
