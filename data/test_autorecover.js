/* 后台监控/自动恢复/去重修复 的静态回归断言 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  [OK] ' + name); }
  else { fail++; console.log('  [FAIL] ' + name); }
}

console.log('=== engine.js ===');
const e = read('app/engine.js');
ok('autoStart 字段存在', /autoStart:\s*false/.test(e));
ok('loadConfig 恢复 autoStart', /S\.autoStart\s*=\s*saved\.autoStart\s*===\s*true/.test(e));
ok('saveConfig 持久化 autoStart', /cfg\.autoStart\s*=\s*S\.autoStart/.test(e));
ok('start() 置 autoStart=true', /S\.autoStart\s*=\s*true/.test(e));
ok('stop() 置 autoStart=false', /S\.autoStart\s*=\s*false/.test(e));
const startBody = e.slice(e.indexOf('function start()'), e.indexOf('function stop()'));
const startCodeOnly = startBody.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
ok('start() 不再调用 loadConfig', !/loadConfig\(\)/.test(startCodeOnly));
ok('localDay 本地日期函数存在', /function localDay\(\)/.test(e));
ok('预警历史读取用 localDay', /const today\s*=\s*localDay\(\)/.test(e));
ok('预警历史保存用 localDay', /date:\s*localDay\(\)/.test(e));
ok('预警历史日期判断不再用 toISOString', !/raw\.date[\s\S]{0,20}toISOString/.test(e));
ok('alertKeys 数组兼容处理', /Array\.isArray\(S\.alertKeys\)/.test(e));
ok('autoStart 自动恢复逻辑存在', /if \(S\.autoStart\)\s*\{[\s\S]{0,300}start\(\)/.test(e));
ok('心跳写入 ygc_last_tick', /ygc_last_tick/.test(e) && /heartbeat\(\)/.test(e));
ok('tick 成功时写心跳', /S\.stats\.lastQuoteTs[\s\S]{0,120}heartbeat\(\)/.test(e));

console.log('=== MainActivity.java ===');
const m = read('android/app/src/main/java/com/yueguco/monitor/MainActivity.java');
ok('返回键 moveTaskToBack', /moveTaskToBack\(true\)/.test(m));
ok('onDestroy 条件置空 webview', /if \(MonitorService\.appWebView == webView\)/.test(m));
ok('onStop 不置空 webview', !/onStop\(\)\s*\{[\s\S]{0,250}appWebView\s*=\s*null/.test(m));
ok('onRestart 重置 webview 引用', /onRestart\(\)[\s\S]{0,200}MonitorService\.appWebView = webView/.test(m));
ok('WakeLock 移出 Activity', !/wakeLock\.acquire/.test(m));

console.log('=== MonitorService.java ===');
const s = read('android/app/src/main/java/com/yueguco/monitor/MonitorService.java');
ok('Service 持有并获取 WakeLock', /wakeLock\s*=\s*pm\.newWakeLock/.test(s) && /wakeLock\.acquire\(\)/.test(s));
ok('watchdog 心跳阈值定义', /STALE_LIMIT_MS\s*=\s*\d{5,6}/.test(s));
ok('watchdog 定时检测', /scheduleAtFixedRate\(this::checkHeartbeat/.test(s));
ok('读 JS 心跳 localStorage', /localStorage\.getItem\('ygc_last_tick'\)/.test(s));
ok('心跳停滞自动 reload', /wv\.reload\(\)/.test(s));
ok('网络恢复监听', /registerNetworkCallback/.test(s) && /onAvailable/.test(s));
ok('START_STICKY 重建', /START_STICKY/.test(s));
ok('唤醒 tick 检查 running', /Engine\.state\.running/.test(s));

console.log('=== 同步校验 ===');
ok('assets/engine.js 与 app/engine.js 一致', read('app/engine.js') === read('android/app/src/main/assets/engine.js'));
ok('assets/sw.js 与 app/sw.js 一致', read('app/sw.js') === read('android/app/src/main/assets/sw.js'));
ok('sw 缓存版本随版本升级', /ygc-monitor-v\d+/.test(read('app/sw.js')));

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
