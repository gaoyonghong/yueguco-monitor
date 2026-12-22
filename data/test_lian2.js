// v34 连板研究页与数据测试（v35 扩展：最近一周 + 待验证预测）
const fs=require('fs'),path=require('path'),vm=require('vm');
const ROOT=path.join(__dirname,'..');
let pass=0,fail=0;
function ok(c,m){if(c){pass++;console.log('  ✓ '+m)}else{fail++;console.log('  ✗ '+m)}}

console.log('=== ① 数据文件 ===');
const D=JSON.parse(fs.readFileSync(path.join(ROOT,'data','lian2_final.json'),'utf8'));
ok(D.meta.total===D.rows.length-D.meta.pending_total,'已验证样本数=总行数-待验证数');
ok(D.meta.total>=155 && D.meta.pending_total>=1,'样本已扩到最近一周并含待验证预测');
ok(D.meta.last_date==='20261221','数据已滚动到12-21 ('+D.meta.last_date+')');
ok(D.meta.pending_total===4,'最新交易日4只待验证预测 ('+D.meta.pending_total+')');
ok(Math.abs(D.meta.base_rate-19.6)<1.5,'基础连板率≈19.x% ('+D.meta.base_rate+')');
ok(D.meta.b2_touch>=48 && D.meta.b2_broken>=16,'二板触及'+D.meta.b2_touch+'/炸板'+D.meta.b2_broken);
ok(D.meta.m5_covered>=55,'分时覆盖'+D.meta.m5_covered+'例');
ok(D.days.length>=59,'交易日'+D.days.length+'天');
ok(D.meta.last_date===D.days[0].date,'last_date与最新交易日一致');
// 12-18三只原pending已验证
const d18=D.rows.filter(t=>t.date==='20261218');
ok(d18.length===3 && d18.every(t=>t.is_lian===0 && t.ret_open!=null),'12-18三只pending已回填竞价并验证未连板');

console.log('=== ② APP数据文件 ===');
global.window={};
vm.runInNewContext(fs.readFileSync(path.join(ROOT,'app','lian2_data.js'),'utf8'),{window:global.window});
const AD=global.window.LIAN2_DATA;
ok(!!AD,'LIAN2_DATA已定义');
ok(AD.rows.length===D.rows.length,'APP数据rows与数据集一致');
ok(AD.days.length===D.days.length,'APP数据days与数据集一致');
ok(AD.rows[0].score!==undefined && AD.rows[0].buy_point!=='undefined','APP行含打分与买点');
ok(AD.rows.every(r=>r.score>=0&&r.score<=100),'所有预测分在0-100');
ok(AD.rows.filter(r=>!r.pending).every(r=>r.b2risk>=0&&r.b2risk<=100),'已验证行二板风险分在0-100');

const DONE=AD.rows.filter(r=>!r.pending);
const PEND=AD.rows.filter(r=>r.pending);
console.log('=== ③ 分层单调性（统计排除待验证行）===');
const grp={};
DONE.forEach(r=>{(grp[r.level]=grp[r.level]||[]).push(r.is_lian)});
const rate=k=>grp[k]?grp[k].reduce((a,b)=>a+b,0)/grp[k].length:0;
const l=rate('低'),m=rate('中'),h=rate('高'),e=rate('极高');
ok(l<=m&&m<=h&&h<=e,'连板率分层单调: 低'+l.toFixed(2)+' 中'+m.toFixed(2)+' 高'+h.toFixed(2)+' 极高'+e.toFixed(2));
ok(e>l*2,'极高档连板率是低档2倍以上');

console.log('=== ④ 二板炸板风险区分 ===');
const touch=DONE.filter(r=>r.d1_touch_2board);
const brk={};
touch.forEach(r=>{(brk[r.b2riskLevel]=brk[r.b2riskLevel]||[]).push(r.d1_broken_2board)});
const brate=k=>brk[k]?brk[k].reduce((a,b)=>a+b,0)/brk[k].length:0;
ok(brate('高风险')>brate('低风险')*3,'高风险炸板率>低风险3倍: '+brate('高风险').toFixed(2)+' vs '+brate('低风险').toFixed(2));

console.log('=== ⑤ 买点决策有效性 ===');
const byBuy={};
DONE.forEach(r=>{(byBuy[r.buy_point]=byBuy[r.buy_point]||[]).push(r)});
const buyLian=k=>byBuy[k]?byBuy[k].filter(r=>r.is_lian).length/byBuy[k].length:0;
ok(buyLian('打板')>buyLian('放弃'),'打板连板率>放弃');
ok(buyLian('打板')>0.5,'打板组连板率>50%');
ok(byBuy['放弃'].every(r=>r.is_lian===0),'放弃组无连板');

console.log('=== ⑥ 界面接线 ===');
const idx=fs.readFileSync(path.join(ROOT,'app','index.html'),'utf8');
const ui=fs.readFileSync(path.join(ROOT,'app','ui.js'),'utf8');
const main=fs.readFileSync(path.join(ROOT,'app','main.js'),'utf8');
const css=fs.readFileSync(path.join(ROOT,'app','css.css'),'utf8');
ok(idx.includes('id="page-lian2"'),'连板页区块存在');
ok(idx.includes('data-page="lian2"'),'连板tab存在');
ok(idx.indexOf('id="page-lian2"')>idx.indexOf('id="page-risk"'),'连板页在风控页后');
ok(idx.indexOf('data-page="lian2"')>idx.indexOf('data-page="risk"'),'连板tab在风控tab后');
ok(idx.includes('src="lian2_data.js"'),'数据脚本已引入');
ok(/function renderLian2/.test(ui),'renderLian2函数存在');
ok(ui.includes('renderLian2, setLian2Filter'),'导出含连板函数');
ok(main.includes("dataset.page === 'lian2'"),'tab切换绑定');
ok(main.includes("'lian2List'"),'点击委托绑定');
ok(main.includes('setLian2Filter'),'筛选器绑定');
ok(css.includes('.lian2-stats')&&css.includes('.l2card'),'连板页样式存在');
ok(css.includes('overflow-x:auto')&&css.includes('.tabbar'),'tabbar支持横向滚动');

console.log('=== ⑦ 研究报告 ===');
const rep=fs.readFileSync(path.join(ROOT,'首板进二板连板预测研究报告.html'),'utf8');
ok(rep.includes('首板进二板'),'报告标题正确');
ok(rep.includes('免责声明'),'含免责声明');
ok(rep.includes('echarts'),'含ECharts图表');
ok((rep.match(/class="chart"/g)||[]).length>=5,'至少5张图');

console.log('=== ⑧ v35 最近一周 + 待验证预测 ===');
ok(PEND.length===AD.meta.pending_total && PEND.length>0,'待验证预测行数='+PEND.length);
ok(PEND.every(r=>r.date===AD.meta.last_date),'待验证行全部属于最新交易日');
ok(PEND.every(r=>r.ret_open===null && r.is_lian===null && r.b2risk===null),'待验证行无次日结果/无二板风险分');
ok(PEND.every(r=>r.buy_point==='待竞价' && r.auction==='待竞价'),'待验证行买点/竞价标为待竞价');
ok(PEND.every(r=>r.auction_plan && r.auction_plan.indexOf('竞价≥5%')>=0),'待验证行含竞价分档预案');
ok(PEND.every(r=>r.score>=0 && r.scoreDetail && r.scoreDetail.length),'待验证行仍有L1预测分与因子明细');
ok(PEND.some(r=>r.first_src==='5m'),'5分钟分时补推首封时间生效');
ok(AD.rows.some(r=>r.first_src==='5m' && r.first_time),'补推行含首封时间');
const week=new Set(AD.days.slice(0,5).map(x=>x.date));
ok(week.has('20261215')&&week.has('20261216')&&week.has('20261218'),'最近一周含12-15/12-16/12-18');
ok(DONE.filter(r=>week.has(r.date)).length>=4,'最近一周含已验证首板样本');
ok(AD.days[0].pending===PEND.length,'最新交易日days聚合含待验证计数');
const build=fs.readFileSync(path.join(ROOT,'data','build_lian2_dataset.py'),'utf8');
ok(build.includes('END = idx_dates[-1]'),'数据窗口END动态跟随指数最新交易日');
ok(build.includes('pending = 1')&&build.includes('first_from_5m'),'构建脚本支持pending行与5分钟补推');
ok(idx.includes('id="lian2Quick"')&&idx.includes('data-quick="week"')&&idx.includes('data-quick="last"'),'快捷入口HTML: 最近一周/上个交易日预测');
ok(idx.includes('value="待竞价"'),'买点筛选含待竞价');
ok(ui.includes('lian2State.quick')&&ui.includes("renderLian2Quick"),'UI支持快捷状态与激活态');
ok(ui.includes('l2tag pending')&&ui.includes('竞价预案：'),'UI待验证卡片渲染');
ok(main.includes("'lian2Quick'"),'快捷入口点击绑定');
ok(css.includes('.lian2-quick')&&css.includes('.l2card.pending')&&css.includes('.l2tag.pending'),'待验证样式存在');

console.log('=== ⑦ v37 网络日线/盘后复盘/数据源择优 ===');
const netDay=JSON.parse(fs.readFileSync(path.join(ROOT,'data','daily_network.json'),'utf8'));
ok(netDay['000001'] && netDay['000001'].slice(-1)[0].date===20261221,'网络日线指数到12-21');
ok(Object.keys(netDay).length>=120,'网络日线覆盖'+Object.keys(netDay).length+'只');
const fetchNet=fs.readFileSync(path.join(ROOT,'data','fetch_daily_network.py'),'utf8');
ok(fetchNet.includes('fetch_tx')&&fetchNet.includes('fetch_sina'),'网络日线腾讯主源+新浪备源');
const build2=fs.readFileSync(path.join(ROOT,'data','build_lian2_dataset.py'),'utf8');
ok(build2.includes('NET_DAY')&&build2.includes('daily_network.json'),'构建脚本优先读网络日线');
const rv=JSON.parse(fs.readFileSync(path.join(ROOT,'data','review_alerts.json'),'utf8'));
ok(rv.date==='20261221' && rv.stocks.length===4,'盘后复盘含今日4只首板');
ok(rv.stocks.every(s=>s.alerts.some(a=>a.type==='sealed_limit')),'4只均回算出封板预警');
ok(rv.stocks.some(s=>s.alerts.some(a=>a.type==='fast_rise')),'有急速拉升预警回算');
const idxJs=fs.readFileSync(path.join(ROOT,'app','index.html'),'utf8');
ok(idxJs.includes('review_alerts_data.js')&&idxJs.includes('id="reviewAlertsBox"'),'复盘预警区已接入APP');
ok(idxJs.includes('value="auto"'),'数据源自动择优选项存在');
const api=fs.readFileSync(path.join(ROOT,'app','api.js'),'utf8');
ok(api.includes('ensureAutoOrder')&&api.includes('probeOne'),'API数据源探测择优');
ok(api.includes("dataSource !== 'auto'")&&api.includes('next()'),'API自动降级链');
ok(ui.includes('refreshLian2Auction')&&ui.includes('lian2State.live'),'连板页联网回填竞价');
const refresh=fs.readFileSync(path.join(ROOT,'data','daily_refresh.py'),'utf8');
ok(refresh.includes('fetch_network_daily')&&refresh.includes('build_review_alerts.py'),'每日刷新含网络日线与复盘回算');

console.log('\n结果: '+pass+' 通过 / '+fail+' 失败');
process.exit(fail?1:0);
