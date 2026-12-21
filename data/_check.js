
var DATA = {
  months: ["2025-12","2026-01","2026-02","2026-03","2026-04","2026-05","2026-06","2026-07","2026-08","2026-09","2026-10","2026-11","2026-12"],
  monthWin: [48.5,46.7,48.0,58.7,50.0,46.3,64.6,48.3,38.6,42.5,43.8,62.5,28.6],
  monthAvg: [0.67,1.34,-0.48,1.6,0.61,0.48,1.92,0.9,0.02,0.43,-0.02,2.93,-2.67],
  sellNames: ["次日最高","次日开盘","次日收盘","持有2日","持有3日","持有5日"],
  sellWin: [84.5,58.4,49.8,46.9,45.5,42.4],
  sellAvg: [4.99,1.45,0.90,0.64,0.56,-0.47],
  posNames: ["低位<30%","中位30-60%","高位60-85%","极高位>85%"],
  posWin: [62.2,41.2,50.9,49.3],
  posAvg: [2.95,-0.12,0.97,0.61],
  idxNames: ["大跌<-2%","小跌-2~-0.5%","震荡±0.5%","小涨0.5~2%","大涨>2%"],
  idxWin: [33.3,45.0,45.0,53.3,100.0],
  idxAvg: [-0.36,-0.32,0.41,1.51,6.48],
  comboNames: ["全样本","系统A 低位+线上","系统B 低位+大盘小涨","系统D 三条件","系统E 低位+线上+温和量","系统F 低位+小涨+乖离<5%","反面 中位首板"],
  comboWin: [58.4,72.7,80.0,65.4,68.8,76.7,50.4],
  comboAvg: [1.45,2.04,2.97,2.18,1.69,3.01,0.82]
};

var UP = "#c62828", DOWN = "#2e7d32", ACC = "#1a4d7a";
function barColor(v){ return v >= 0 ? UP : DOWN; }

// 卖出方式
var cSell = echarts.init(document.getElementById('sellChart'));
cSell.setOption({
  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
  legend: { data: ['胜率','平均收益'], top: 0 },
  grid: { left: 50, right: 55, top: 40, bottom: 30 },
  xAxis: { type: 'category', data: DATA.sellNames, axisLabel: { interval: 0, fontSize: 11 } },
  yAxis: [
    { type: 'value', name: '胜率%', min: 0, max: 100 },
    { type: 'value', name: '收益%', min: -2, max: 6 }
  ],
  series: [
    { name: '胜率', type: 'bar', data: DATA.sellWin.map(function(v){ return {value:v, itemStyle:{color:ACC}}; }), label:{show:true,position:'top',formatter:'{c}%',fontSize:11} },
    { name: '平均收益', type: 'line', yAxisIndex: 1, data: DATA.sellAvg, symbolSize: 8, lineStyle:{width:3,color:UP}, itemStyle:{color:UP}, label:{show:true,position:'top',formatter:'{c}%',fontSize:11} }
  ]
});

// 位置
var cPos = echarts.init(document.getElementById('posChart'));
cPos.setOption({
  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
  legend: { data: ['收盘胜率','收盘平均收益'], top: 0 },
  grid: { left: 50, right: 55, top: 40, bottom: 30 },
  xAxis: { type: 'category', data: DATA.posNames },
  yAxis: [
    { type: 'value', name: '胜率%', min: 0, max: 100 },
    { type: 'value', name: '收益%', min: -2, max: 5 }
  ],
  series: [
    { name: '收盘胜率', type: 'bar', data: DATA.posWin.map(function(v){ return {value:v, itemStyle:{color:ACC}}; }), label:{show:true,position:'top',formatter:'{c}%',fontSize:11} },
    { name: '收盘平均收益', type: 'line', yAxisIndex: 1, data: DATA.posAvg, symbolSize: 9, lineStyle:{width:3,color:UP}, itemStyle:{color:UP}, label:{show:true,position:'top',formatter:'{c}%',fontSize:11} }
  ]
});

// 大盘
var cIdx = echarts.init(document.getElementById('idxChart'));
cIdx.setOption({
  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
  legend: { data: ['收盘胜率','平均收益'], top: 0 },
  grid: { left: 50, right: 55, top: 40, bottom: 30 },
  xAxis: { type: 'category', data: DATA.idxNames },
  yAxis: [
    { type: 'value', name: '胜率%', min: 0, max: 100 },
    { type: 'value', name: '收益%', min: -2, max: 8 }
  ],
  series: [
    { name: '收盘胜率', type: 'bar', data: DATA.idxWin.map(function(v){ return {value:v, itemStyle:{color:ACC}}; }), label:{show:true,position:'top',formatter:'{c}%',fontSize:11} },
    { name: '平均收益', type: 'line', yAxisIndex: 1, data: DATA.idxAvg, symbolSize: 9, lineStyle:{width:3,color:UP}, itemStyle:{color:UP}, label:{show:true,position:'top',formatter:'{c}%',fontSize:11} }
  ]
});

// 组合系统 横向条形
var cCombo = echarts.init(document.getElementById('comboChart'));
cCombo.setOption({
  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
  legend: { data: ['高开胜率','收盘胜率'], top: 0 },
  grid: { left: 190, right: 60, top: 40, bottom: 30 },
  xAxis: { type: 'value', name: '胜率%', min: 0, max: 100 },
  yAxis: { type: 'category', data: DATA.comboNames, axisLabel: { fontSize: 11 }, inverse: true },
  series: [
    { name: '高开胜率', type: 'bar', barGap: '10%', data: DATA.comboWin.map(function(v){ return {value:v, itemStyle:{color:ACC}}; }), label:{show:true,position:'right',formatter:'{c}%',fontSize:11} },
    { name: '收盘胜率', type: 'bar', data: [49.8,72.7,77.5,76.9,81.2,80.0,41.2].map(function(v){ return {value:v, itemStyle:{color:UP}}; }), label:{show:true,position:'right',formatter:'{c}%',fontSize:11} }
  ]
});

// 图/表切换
var btnC = document.getElementById('btnSellChart');
var btnT = document.getElementById('btnSellTable');
var chartEl = document.getElementById('sellChart');
var tableEl = document.getElementById('sellTable');
btnC.onclick = function(){
  btnC.className='on'; btnT.className='';
  chartEl.classList.remove('hide'); tableEl.classList.add('hide');
  cSell.resize();
};
btnT.onclick = function(){
  btnT.className='on'; btnC.className='';
  tableEl.classList.remove('hide'); chartEl.classList.add('hide');
};

window.addEventListener('resize', function(){
  cSell.resize(); cPos.resize(); cIdx.resize(); cCombo.resize();
});
