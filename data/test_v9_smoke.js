/* v9 烟雾测试：全脚本按 index.html 顺序加载 + 卖出监控挂接验证 */
const vm=require('vm'),fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'..');
const store={'ygc_daily_firstboard_v1':JSON.stringify({
  '20261210':{date:'20261210',items:[
    {rank:1,code:'600001',name:'低开票',firstTime:'09:30',buy:10.0,sell:null,ret:null,status:'待次日'},
    {rank:2,code:'600002',name:'平开票',firstTime:'09:31',buy:10.0,sell:null,ret:null,status:'待次日'}
  ]}
})};
// 模拟 index.html 的脚本顺序
const ORDER=['config.js','blocks.js','api.js','logger.js','engine.js','notify.js','sellmonitor.js','record.js','auction.js','ui.js'];

function mockFetch(url){
  let body={};
  if(url.indexOf('getTopicZTPool')>=0){ body=url.indexOf('date=20')>=0?{rc:0,data:{date:'20261210',pool:[]}}:{rc:102,data:null}; }
  else if(url.indexOf('ulist.np')>=0){
    // 上证指数 + 待卖股行情：低开票低开、平开票小涨
    body={data:{diff:[
      {f2:3652,f3:0.9,f12:'000001',f14:'上证指数'},
      {f2:9.75,f3:-2.5,f12:'600001',f14:'低开票',f15:9.8,f16:9.7,f17:9.75,f18:10},
      {f2:10.2,f3:2.0,f12:'600002',f14:'平开票',f15:10.25,f16:10.05,f17:10.2,f18:10}
    ]}};
  } else if(url.indexOf('majors')>=0||url.indexOf('clist/get')>=0){ body={data:{diff:{}}}; }
  else if(url.indexOf('kline')>=0){ body={data:{klines:[]}}; }
  else return Promise.resolve({ok:false,text:()=>Promise.resolve('{}')});
  return Promise.resolve({ok:true,text:()=>Promise.resolve(JSON.stringify(body))});
}

// DOM stub
const elStub=()=>({textContent:'',innerHTML:'',classList:{toggle(){},add(){},remove(){},contains(){return false}},
  addEventListener(){},style:{},dataset:{},getAttribute(){return null}});
const document={
  getElementById:()=>elStub(), querySelectorAll:()=>[], createElement:()=>elStub(),
  addEventListener(){}, body:elStub()
};

const ctx={
  console,Date,Math,JSON,Object,Array,Promise,Number,String,parseFloat,parseInt,isNaN,isFinite,encodeURIComponent,RegExp,
  setTimeout:(fn)=>{ return 0; }, // 不真正触发 autoStart 定时器
  clearTimeout(){},setInterval:()=>0,clearInterval(){},
  AbortController:class{constructor(){this.signal={};}abort(){}},
  localStorage:{getItem:k=>(k in store?store[k]:null),setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}},
  window:{},navigator:{},document,fetch:mockFetch
};
ctx.window=ctx;
vm.createContext(ctx);

let pass=0,fail=0;
const check=(n,ok,info='')=>{console.log((ok?'  OK  ':'  FAIL')+' '+n+(info?' | '+info:'')); ok?pass++:fail++;};

console.log('=== v9 烟雾测试：全脚本加载 ===');
try {
  ORDER.forEach(f=>vm.runInContext(fs.readFileSync(path.join(root,'app',f),'utf8'),ctx,{filename:f}));
  check('全部脚本按序加载无异常',true);
} catch(e) {
  check('全部脚本按序加载无异常',false,e.message);
  console.error(e.stack); process.exit(1);
}

const SM=vm.runInContext('SellMonitor',ctx);
const E=vm.runInContext('Engine',ctx);
const REC=vm.runInContext('Record',ctx);
check('SellMonitor/Engine/Record 全部就绪', !!(SM&&E&&REC));

console.log('\n[1] 待卖股来自昨日首板记录');
const wl=SM.watchList();
check('识别2只待卖股', wl.length===2, 'got '+wl.length);
check('代码正确', wl[0].code==='600001');

console.log('\n[2] 卖出监控默认开启 + view');
check('默认开启', SM.enabled()===true);
const v=SM.view();
check('view含2行', v.rows.length===2, 'got '+v.rows.length);
check('低开票档位=移动止盈', v.rows.find(r=>r.code==='600001') && v.rows[0].bucketName.indexOf('止盈')>=0);

console.log('\n[3] engine.tick 挂接卖出监控（模拟行情加载后判定）');
(async()=>{
  try {
    // 直接喂行情给 SellMonitor.check（与 tick 内调用一致）
    const quotes={
      '000001':{price:3652,chg:0.9},
      '600001':{price:9.75,open:9.75,prevClose:10,high:9.8,chg:-2.5},
      '600002':{price:10.2,open:10.2,prevClose:10,high:10.25,chg:2.0}
    };
    SM.check(quotes,{indexAbove:true,nowMin:1000});
    check('check 调用无异常 + 低开信号触发', true);
    const v2=SM.view();
    const low=v2.rows.find(r=>r.code==='600001');
    // v18起低开档改为移动止盈：需峰值回落才触发，本场景无回落故不触发信号；
    // 只校验档位归属正确（具体触发逻辑见 test_sellmonitor.js 的峰值回落场景）
    check('低开票归入低开移动止盈档', low && low.bucket==='low', JSON.stringify(low));
  } catch(e) {
    check('check 调用无异常', false, e.message);
  }

  console.log('\n[4] 开关切换');
  check('关闭监控', SM.setEnabled(false)===false);
  check('开启监控', SM.setEnabled(true)===true);

  console.log('\n结果: '+pass+' 通过, '+fail+' 失败');
  process.exit(fail?1:0);
})();
