
var D = {"ic_names": ["大盘当日涨幅%", "连板数", "开盘涨幅%", "板块平均涨幅%", "板块涨超5%家数", "全天量比", "早盘30m收盘涨幅%", "板块涨停家数", "开板次数", "早盘成交占比%", "守板分钟数", "守板时长占比"], "ic_vals": [0.226, -0.238, -0.25, 0.297, 0.317, -0.318, 0.403, 0.471, -0.52, 0.576, 0.927, 0.927], "lay_names": ["低(0-39)", "中(40-59)", "高(60-79)", "极高(80+)"], "lay_break": [8.3, 6.7, 41.7, 75.0], "lay_n": [12, 15, 12, 16], "rule_names": ["首封≤09:40", "首封≤09:35", "开盘涨幅≥7%", "开盘涨幅≥5%", "60日分位≥70%", "60日分位≥85%", "20日乖离≥15%", "20日乖离≥10%", "开板≥2次", "开板≥1次", "守板占比<50%", "封板放量<2倍", "封板放量≥4倍", "大盘破20线", "大盘下跌", "板块涨停≥3家", "板块涨停=0家", "板块平均涨幅<0", "连板≥2", "20日涨停≥3次"], "rule_break": [42.4, 42.3, 62.5, 50.0, 62.5, 71.4, 50.0, 45.5, 60.0, 59.4, 94.7, 38.5, 16.7, 57.1, 36.8, 11.1, 100.0, 47.1, 42.1, 33.3], "bins": ["0", "10", "20", "30", "40", "50", "60", "70", "80", "90", "100"], "dist_seal": [2, 2, 3, 4, 11, 3, 4, 3, 3, 1, 0], "dist_break": [1, 0, 0, 0, 1, 0, 3, 2, 4, 3, 5], "times": ["09:35", "09:40", "09:45", "09:50", "09:55", "10:00"], "path_seal": [6.21, 6.9, 8.14, 9.09, 9.97, 10.05], "path_break": [6.06, 6.15, 5.99, 6.07, 6.54, 6.82]};
function init(id, opt){var el=document.getElementById(id); if(el) echarts.init(el).setOption(opt);}
init('c_path', {
 tooltip:{trigger:'axis'}, legend:{data:['封稳组','炸板组']},
 xAxis:{type:'category',data:D.times}, yAxis:{type:'value',name:'涨幅%'},
 series:[
  {name:'封稳组',type:'line',smooth:true,data:D.path_seal,itemStyle:{color:'#d9463f'},lineStyle:{width:3}},
  {name:'炸板组',type:'line',smooth:true,data:D.path_break,itemStyle:{color:'#1a9c6b'},lineStyle:{width:3}}
 ]
});
init('c_rule', {
 tooltip:{trigger:'axis'}, grid:{left:140},
 xAxis:{type:'value',name:'炸板率%'}, yAxis:{type:'category',data:D.rule_names.slice().reverse()},
 series:[{type:'bar',data:D.rule_break.slice().reverse().map(function(v){return {value:v,itemStyle:{color:v>=50?'#d9463f':(v>=30?'#d97706':'#1a9c6b')}};}),label:{show:true,position:'right',formatter:'{c}%'}}]
});
init('c_ic', {
 tooltip:{trigger:'axis'}, grid:{left:130},
 xAxis:{type:'value',name:'IC'}, yAxis:{type:'category',data:D.ic_names},
 series:[{type:'bar',data:D.ic_vals.map(function(v){return {value:v,itemStyle:{color:v>0?'#d9463f':'#1a9c6b'}};}),label:{show:true,position:'right'}}]
});
init('c_layer', {
 tooltip:{trigger:'axis'}, legend:{data:['炸板率']},
 xAxis:{type:'category',data:D.lay_names}, yAxis:{type:'value',name:'炸板率%'},
 series:[{type:'bar',data:D.lay_break.map(function(v){return {value:v,itemStyle:{color:v>=50?'#d9463f':(v>=30?'#d97706':'#1a9c6b')}};}),label:{show:true,position:'top',formatter:'{c}%'},barWidth:'50%'}]
});
init('c_dist', {
 tooltip:{trigger:'axis'}, legend:{data:['封稳','炸板']},
 xAxis:{type:'category',data:D.bins}, yAxis:{type:'value',name:'样本数'},
 series:[
  {name:'封稳',type:'bar',stack:'t',data:D.dist_seal,itemStyle:{color:'#1a9c6b'}},
  {name:'炸板',type:'bar',stack:'t',data:D.dist_break,itemStyle:{color:'#d9463f'}}
 ]
});
