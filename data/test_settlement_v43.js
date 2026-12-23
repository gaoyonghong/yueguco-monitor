/* v43 专项测试：首板结算记录不应把峰值回落止盈误记为「竞价卖」
 * 基于 2026-12-23 真实 1 分钟分时与日线
 */
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } }

const MIN = {
  '002366': [['0930',5.45],['0931',5.55],['0932',5.59],['0933',5.60],['0934',5.54],
             ['0935',5.50],['0936',5.57],['0937',5.53],['0938',5.51],['0939',5.52],
             ['0940',5.46],['0941',5.49],['0942',5.48],['0943',5.48],['0944',5.49],['0945',5.44]],
  '603719': [['0930',10.69],['0931',10.88],['0932',11.14],['0933',11.14],['0934',11.14],
             ['0935',10.91],['0936',10.95],['0937',11.14],['0938',11.14],['0939',11.14],
             ['0940',11.14],['0941',11.14],['0942',11.14],['0943',11.14],['0944',11.14],['0945',11.14]]
};
const DAILY = {
  '002366': [{date:'2026-12-21',open:5.00,close:4.97,high:5.01,low:4.87},
             {date:'2026-12-22',open:4.94,close:5.47,high:5.47,low:4.85},
             {date:'2026-12-23',open:5.45,close:5.27,high:5.63,low:5.25}],
  '603719': [{date:'2026-12-21',open:9.01,close:9.21,high:9.21,low:8.92},
             {date:'2026-12-22',open:9.21,close:10.13,high:10.13,low:9.21},
             {date:'2026-12-23',open:10.69,close:10.73,high:11.14,low:10.54}]
};
const ITEMS = () => [
  {rank:1,code:'002366',name:'融发核电',firstTime:'09:30:00',buy:0,sell:null,ret:null,status:'待次日'},
  {rank:2,code:'603719',name:'良品铺子',firstTime:'09:35:00',buy:0,sell:null,ret:null,status:'待次日'}
];

function makeCtx(opt) {
  opt = opt || {};
  const store = {};
  const localStorage = { getItem:k=>k in store?store[k]:null, setItem:(k,v)=>{store[k]=String(v)}, removeItem:k=>{delete store[k]} };
  const delta = new Date(2026,11,23,20,9,0).getTime() - Date.now();
  const sb = { localStorage, console, Math, Notify:{send(){}} };
  sb.window = sb;
  sb.__clock = null;
  const BaseDate = Date;
  sb.Date = class extends BaseDate {
    constructor(...a){ super(...(a.length ? a : [sb.__clock || new BaseDate().getTime() + delta])); }
    static now(){ return sb.__clock || new BaseDate().getTime() + delta; }
  };
  sb.__setClock = ts => { sb.__clock = ts; };
  store['ygc_daily_firstboard_v1'] = JSON.stringify({'20261222':{date:'20261222',items:ITEMS()}});
  let minuteCalls = 0;
  sb.API = {
    fetchDailyOpen: async code => (opt.daily || DAILY)[code] || [],
    fetchMinute: async code => {
      minuteCalls++;
      return (opt.minute || MIN)[code] ? (opt.minute || MIN)[code].map(([time,price])=>({time,price})) : [];
    },
    today8: () => opt.today8 || '20261223'
  };
  sb.__minuteCalls = () => minuteCalls;
  vm.createContext(sb);
  ['config.js','logger.js','record.js','sellmonitor.js'].forEach(f =>
    vm.runInContext(fs.readFileSync(path.join(ROOT,'app',f),'utf8'), sb, {filename:f}));
  ['CONFIG','LOG','Record','SellMonitor'].forEach(k => { sb[k] = vm.runInContext(k, sb); });
  return sb;
}
const label = it => it.exitMode || (it.status === '策略卖出' ? '策略卖出' : '竞价卖');

(async () => {
  console.log('\n[1] 收盘后结算：无盘中信号时用当日分时回放峰值回落止盈');
  {
    const sb = makeCtx();
    sb.SellMonitor.check({
      '002366':{code:'002366',name:'融发核电',prevClose:5.47,open:5.45,price:5.27,high:5.63,chg:-3.66},
      '603719':{code:'603719',name:'良品铺子',prevClose:10.13,open:10.69,price:10.73,high:11.14,chg:5.92}
    }, {indexAbove:true, boardLian:{}, nowMin:2009});
    ok(sb.LOG.get('alert').filter(l=>l.extra && l.extra.sellSignal).length === 0, '收盘后不产生实时卖出信号');
    const r = await sb.Record.fillReturns();
    const it = sb.Record.load()['20261222'].items;
    ok(it[0].exitSig === 'trail_low' && it[0].sell === 5.54 && it[0].ret === 1.28, '002366 低开回落1%止盈 5.54 (+1.28%)');
    ok(it[1].exitSig === 'trail_stop' && it[1].sell === 10.91 && it[1].ret === 7.7, '603719 平开回落0.5%止盈 10.91 (+7.70%)');
    ok(label(it[0]).indexOf('止盈') >= 0 && label(it[1]).indexOf('止盈') >= 0, '界面文案为峰值回落止盈而非竞价卖');
    ok(r.corrected === 0 && sb.__minuteCalls() === 2, '各取一次当日分时完成回放');
  }

  console.log('\n[2] 已被旧版误记为「竞价卖」的记录，点结算自动校正');
  {
    const sb = makeCtx();
    const it = sb.Record.load()['20261222'].items;
    it[0].buy=5.47; it[0].sell=5.45; it[0].ret=-0.37; it[0].status='已结算';
    it[1].buy=10.13; it[1].sell=10.69; it[1].ret=5.53; it[1].status='已结算';
    const r = await sb.Record.fillReturns();
    ok(r.corrected === 2, '校正 2 笔');
    ok(it[0].sell === 5.54 && it[0].ret === 1.28 && it[0].exitSig === 'trail_low', '002366 纠正为 +1.28%');
    ok(it[1].sell === 10.91 && it[1].ret === 7.7 && it[1].exitSig === 'trail_stop', '603719 纠正为 +7.70%');
  }

  console.log('\n[3] 实时卖出信号优先，不被回放覆盖');
  {
    const sb = makeCtx();
    sb.Record.applyStrategyExit('20261222','002366',{price:5.55,sig:'trail_low',mode:'盘中实时止盈',time:'09:34:10',buy:5.47});
    const r = await sb.Record.fillReturns();
    const it = sb.Record.load()['20261222'].items;
    ok(it[0].exitMode === '盘中实时止盈' && it[0].sell === 5.55, '保留盘中实时回写价与模式');
    ok(it[1].exitSig === 'trail_stop' && it[1].sell === 10.91, '另一只仍由回放补齐');
  }

  console.log('\n[4] 日志回填优先于回放');
  {
    const sb = makeCtx();
    sb.LOG.add({type:'alert',message:'【卖出策略·日志止盈价】融发核电(002366)',extra:{
      sellSignal:'trail_low',buyDate:'20261222',price:5.58,chg:2.01}});
    await sb.Record.fillReturns();
    const it = sb.Record.load()['20261222'].items;
    ok(it[0].exitMode === '日志止盈价' && it[0].sell === 5.58, '日志中的真实触发价优先');
  }

  console.log('\n[5] 非 T+1 当日（历史结算）不误用今日分时');
  {
    const sb = makeCtx({today8:()=>'20261224'});
    await sb.Record.fillReturns();
    const it = sb.Record.load()['20261222'].items;
    ok(sb.__minuteCalls() === 0, '不调用当日分时接口');
    ok(it[0].sell === 5.45 && it[0].exitMode === '竞价卖', '002366 按竞价卖并显式标注');
    ok(it[1].sell === 10.69 && it[1].exitMode === '竞价卖', '603719 按竞价卖并显式标注');
  }

  console.log('\n[6] 阈值手改生效 + 高开≥6% 不自动回放');
  {
    const sb = makeCtx();
    sb.CONFIG.thresholds.trailMidFall = 3.0;  // 回落2.06% < 3% 不应触发
    await sb.Record.fillReturns();
    const it = sb.Record.load()['20261222'].items;
    ok(it[0].exitSig === 'trail_low', '低开档阈值未受影响仍触发');
    ok(it[1].exitSig == null && it[1].sell === 10.69 && it[1].exitMode === '竞价卖', '平开档手改3%后回落2.06%不触发，按竞价卖');
  }
  {
    const sb = makeCtx({
      minute:{'002366':MIN['002366'],'603719':[['0930',10.69],['0931',11.20],['0932',10.80]]},
      daily:{...DAILY,'603719':[...DAILY['603719'].slice(0,2),{date:'2026-12-23',open:11.00,close:10.73,high:11.20,low:10.54}]}
    });
    await sb.Record.fillReturns();
    const it = sb.Record.load()['20261222'].items;
    ok(it[1].exitSig == null && it[1].sell === 11.00, '高开≥6%→开盘11.00，不自动回放(留给三条件门控/实时信号)');
  }

  console.log('\n[7] UI 文案兜底');
  {
    const ui = fs.readFileSync(path.join(ROOT,'app/ui.js'),'utf8');
    ok(ui.indexOf("esc(it.exitMode || (it.status === '策略卖出' ? '策略卖出' : '竞价卖'))") >= 0,
       '策略卖出缺 exitMode 时显示「策略卖出」，不再误标「竞价卖」');
    const main = fs.readFileSync(path.join(ROOT,'app/main.js'),'utf8');
    ok(main.indexOf('按当日分时回放校正为峰值回落止盈') >= 0, '结算提示反馈回放校正笔数');
  }

  console.log('\n结果: PASS=' + pass + ' FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})();
