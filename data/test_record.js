const vm=require('vm'),fs=require('fs'),path=require('path');
const root=process.cwd();
// 模拟 API.fetchLimitUpPool() 的标准化输出（字段映射已在 api.js 完成）
const zt={date:'20261208',list:[
 {code:'688797',name:'臻宝科技',firstTime:'09:25:00',lastTime:'09:25:00',fund:5e7,boardCount:0,boards:1,theme:'半导体'},
 {code:'000017',name:'深中华A',firstTime:'09:35:00',lastTime:'09:40:00',fund:3e7,boardCount:1,boards:1,theme:'黄金'},
 {code:'999999',name:'非池股',firstTime:'09:30:00',lastTime:'09:30:00',fund:1e7,boardCount:0,boards:1,theme:'测试'},
 {code:'002131',name:'利欧股份',firstTime:'09:45:00',lastTime:'09:45:00',fund:2e7,boardCount:0,boards:1,theme:'AI'}
]};
const bars={
 '688797':[{date:'2026-12-05',open:9,close:10,high:10,low:9},{date:'2026-12-08',open:10,close:11,high:11,low:10},{date:'2026-12-09',open:11.5,close:11.8,high:12,low:11.4}],
 '000017':[{date:'2026-12-05',open:9,close:10,high:10,low:9},{date:'2026-12-08',open:10,close:11,high:11,low:10},{date:'2026-12-09',open:10.5,close:10.8,high:11,low:10.4}]
};
const store={};
const ctx={console,Date,Math,JSON,Object,Array,Promise,Number,String,parseFloat,parseInt,isFinite,encodeURIComponent,setTimeout,clearTimeout,setInterval:()=>1,clearInterval:()=>{},alert:()=>{},localStorage:{getItem:k=>store[k]||null,setItem:(k,v)=>{store[k]=v}},window:{},navigator:{},document:{getElementById:()=>null,addEventListener:()=>{},querySelectorAll:()=>[]}};
vm.createContext(ctx);
['config.js','api.js','record.js'].forEach(f=>vm.runInContext(fs.readFileSync(path.join(root,'app',f),'utf8'),ctx));
ctx.__zt=zt; ctx.__bars=bars;
vm.runInContext('API.fetchLimitUpPool=async()=>__zt; API.fetchDailyOpen=async(c)=>__bars[c]||[];',ctx);
vm.runInContext('this.__R=Record;',ctx);
const R=ctx.__R;
(async()=>{
console.log('=== 首板记录验证 ===');
const r=await R.captureToday();
console.log(' 捕获:',r.msg,'| 日期:',r.date);
console.log(' 记录:',r.items.map(x=>x.name+'('+x.firstTime+')').join(', '));
console.log(' 仅月股池内且按首封排序:',r.items.map(x=>x.code).join(','));
const filled=await R.fillReturns();
console.log(' 结算笔数:',filled);
console.log(' 统计:',JSON.stringify(R.stats()));
const csv=R.exportCSV();
console.log(' CSV行数:',csv.split('\n').length,'含表头:',csv.indexOf('首封时间')>=0);
console.log((r.items.length===2 && filled>0)?' ✓ 首板记录链路正常':' ✗ 异常');
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
