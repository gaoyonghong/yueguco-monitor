/* 竞价选股验证：首板判定 + 扫描流程 */
const vm=require('vm'),fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'..');
const store={};
const today='20261210';
// 造行情：开盘涨幅与现价涨幅刻意不同，验证竞价用"开盘价口径"
// 开盘涨幅 = (open-prevClose)/prevClose；现价涨幅 chg 故意设为相反方向
const quotes={};
// 000017: 开盘高开5.26%(入选)，但现价涨幅-3%(盘中回落) → 应仍按开盘5.26%入选
// 002131: 开盘高开4.76%(入选)，现价+9%
// 603123: 开盘高开4.35%(入选)，现价+1%
// 600000: 开盘仅+2%(不入选)，现价+8%(盘中拉升) → 不应入选
const cfg=[
  {price:9.2, prevClose:9.5, open:10.0,  chg:-3.2},  // 开盘+5.26 / 现价-3.2
  {price:10.4,prevClose:9.5, open:9.95,  chg:9.0},   // 开盘+4.74 / 现价+9
  {price:8.6, prevClose:8.2, open:8.56,  chg:1.0},   // 开盘+4.39 / 现价+1
  {price:10.3,prevClose:9.5, open:9.69,  chg:8.0}    // 开盘+2.0 / 现价+8
];
['000017','002131','603123','600000'].forEach((c,i)=>{
  quotes[c]=Object.assign({code:c,name:'股票'+c,volRatio:2.1},cfg[i]);
});
// 日K：000017昨日首板(涨10%前日未涨停)，002131昨日连板(连续涨)，603123未涨停
const daily={
 '000017':[{date:'2026-12-07',open:8,close:8.1,high:8.2,low:7.9},{date:'2026-12-08',open:8.1,close:8.2,high:8.3,low:8},{date:'2026-12-09',open:8.2,close:9.0,high:9.0,low:8.1}],
 '002131':[{date:'2026-12-07',open:8,close:8.8,high:8.8,low:7.9},{date:'2026-12-08',open:8.8,close:9.68,high:9.68,low:8.7},{date:'2026-12-09',open:9.68,close:10.65,high:10.65,low:9.6}],
 '603123':[{date:'2026-12-07',open:8,close:8.2,high:8.3,low:7.9},{date:'2026-12-08',open:8.2,close:8.5,high:8.6,low:8.1},{date:'2026-12-09',open:8.5,close:8.7,high:8.8,low:8.4}]
};
function mockFetch(url){
  let body={};
  if(url.indexOf('ulist.np')>=0){ body={data:{diff:Object.values(quotes).map(q=>({f12:q.code,f14:q.name,f2:q.price,f3:q.chg,f17:q.open,f18:q.prevClose,f10:q.volRatio}))}}; }
  else if(url.indexOf('kline/get')>=0){ const m=url.match(/secid=(?:1|0)\.(\d{6})/); const code=m&&m[1]; const b=daily[code]||[]; body={data:{klines:b.map(x=>x.date+','+x.open+','+x.close+','+x.high+','+x.low+',1000')}}; }
  else if(url.indexOf('fqkline')>=0){ const m=url.match(/param=(?:sh|sz)(\d{6})/); const code=m&&m[1]; body={data:{[(code.charAt(0)==='6'?'sh':'sz')+code]:{qfqday:(daily[code]||[]).map(b=>[b.date,b.open,b.close,b.high,b.low,b.open*100])}}}; }
  return Promise.resolve({ok:true,text:()=>Promise.resolve(JSON.stringify(body))});
}
const ctx={console,Date,Math,JSON,Object,Array,Promise,Number,String,parseFloat,parseInt,isFinite,encodeURIComponent,setTimeout,clearTimeout,setInterval:()=>0,clearInterval:()=>{},AbortController:class{constructor(){this.signal={}}abort(){}},localStorage:{getItem:k=>store[k]||null,setItem:(k,v)=>{store[k]=v}},window:{},navigator:{},fetch:mockFetch};
vm.createContext(ctx);
['config.js','blocks.js','api.js','logger.js','engine.js','auction.js'].forEach(f=>vm.runInContext(fs.readFileSync(path.join(root,'app',f),'utf8'),ctx,{filename:f}));
vm.runInContext('this.A=Engine;this.AUC=Auction;',ctx);
const E=ctx.A,AUC=ctx.AUC;

(async()=>{
  let pass=0,fail=0;
  const check=(n,ok,i='')=>{console.log((ok?'  OK  ':'  FAIL')+' '+n+(i?' | '+i:''));ok?pass++:fail++;};
  console.log('=== 竞价选股验证 ===');

  console.log('\n[1] 首板判定逻辑');
  const b1=daily['000017'].map(x=>({...x}));
  b1.__pct=10;
  let st=AUC.prevDayStatus(b1,'股票');
  check('000017 昨首板',st.tag==='首板',JSON.stringify(st));
  const b2=daily['002131'].map(x=>({...x})); b2.__pct=10;
  st=AUC.prevDayStatus(b2,'股票');
  check('002131 昨连板(连续涨停)',st.tag==='连板',JSON.stringify(st));
  const b3=daily['603123'].map(x=>({...x})); b3.__pct=10;
  st=AUC.prevDayStatus(b3,'股票');
  check('603123 未涨停',st.tag==='未涨停',JSON.stringify(st));

  console.log('\n[2] 竞价扫描流程');
  // 用自选池只放4只测试股
  ['000017','002131','603123','600000'].forEach(c=>E.addCustomStock(c,'股票'+c));
  E.setPoolSource('custom');
  const r=await AUC.scan(4);
  check('扫描成功',r.ok,'count='+r.count);
  check('开盘涨幅>4%入选3只',r.count===3,'got '+r.count+' list='+r.list.map(x=>x.code+':'+x.chg).join(','));
  check('600000(开盘仅+2%、现价+8%)未入选→证明用开盘价口径',!r.list.some(x=>x.code==='600000'));
  const f17=r.list.find(x=>x.code==='000017');
  check('000017按开盘+5.26%入选(非现价-3.2)',f17&&Math.abs(f17.chg-5.26)<0.1,'got '+(f17&&f17.chg));
  check('000017保留现价涨幅curChg=-3.2',f17&&Math.abs(f17.curChg-(-3.2))<0.1,'got '+(f17&&f17.curChg));
  check('000017标记昨首板',f17&&f17.prevTag==='首板',f17&&f17.prevTag);
  const f31=r.list.find(x=>x.code==='002131');
  check('002131标记昨连板',f31&&f31.prevTag==='连板',f31&&f31.prevTag);
  check('首板计数正确',r.firstCount===1,'got '+r.firstCount);
  check('按涨幅降序',r.list[0].chg>=r.list[1].chg);

  console.log('\n[3] 持久化与导出');
  const saved=AUC.all();
  check('结果已缓存',saved&&saved.count===3);
  const csv=AUC.exportCSV();
  check('CSV含表头与标记',csv.indexOf('上交易日状态')>=0&&csv.indexOf('首板')>=0);

  console.log('\n结果: '+pass+' PASS / '+fail+' FAIL');
  process.exit(fail?1:0);
})().catch(e=>{console.error('EXCEPTION',e);process.exit(1)});
