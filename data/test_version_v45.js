/* v45 专项：APP 版本号显示与全链路一致性 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  OK  ' + msg); }
  else { fail++; console.log('  FAIL ' + msg); }
}
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

const cfgSrc = read('app/config.js');
const ver = cfgSrc.match(/const APP_VERSION\s*=\s*'([^']+)'/)[1];
const configVer = cfgSrc.match(/version:\s*'([^']+)'/)[1];
const html = read('app/index.html');
const css = read('app/css.css');
const main = read('app/main.js');
const sw = read('app/sw.js');
const gradle = read('android/app/build.gradle');

console.log('== v45 版本显示一致性（APP_VERSION=' + ver + '）==');
ok(ver === 'v45', 'config.js 统一版本常量为 v45');
ok(configVer === ver, 'CONFIG.version 与 APP_VERSION 一致');
ok(html.indexOf('<title>月股池 · 实时打板监控 ' + ver + '</title>') >= 0, '页面标题带版本');
ok(html.indexOf('id="appVer">' + ver + '</span>') >= 0, '顶栏标题带版本徽标');
ok(html.indexOf('id="appVerDetail">') >= 0, '说明页有版本信息区');
ok(css.indexOf('.ver-tag{') >= 0, '版本徽标样式已定义');
ok(main.indexOf('function renderVersion()') >= 0 && main.indexOf('renderVersion();') >= 0, 'main.js 启动渲染版本');
ok(main.indexOf("ygc-monitor-' + ver") >= 0, '说明页缓存版本与 sw 联动');
ok(sw.indexOf("const CACHE = 'ygc-monitor-" + ver + "'") >= 0, 'sw 缓存版本一致');
ok(gradle.indexOf('versionCode 45') >= 0 && gradle.indexOf('versionName "v45"') >= 0,
  'Android versionCode/versionName 与界面一致');

const ASSETS = ['config.js', 'index.html', 'css.css', 'main.js', 'sw.js'];
for (const f of ASSETS) {
  const p = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', f);
  if (fs.existsSync(p)) ok(fs.readFileSync(p, 'utf8') === read('app/' + f), 'assets/' + f + ' 已同步');
}
console.log('PASS=' + pass + ' FAIL=' + fail);
process.exit(fail ? 1 : 0);
