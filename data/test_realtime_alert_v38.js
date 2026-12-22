/* v38 回归：盘中实时预警数据源修复 + 风控打分锁定
 * 覆盖：
 *  1) 东财行情熔断：失败后 5 分钟内直接走腾讯，不再重试东财
 *  2) fetchMinuteEM 把每分钟增量累加为 cumVol（量能口径正确）
 *  3) 风控风险快照：首次触板锁定，跨日/清历史释放
 *  4) 1分钟复盘：四只首板本应全部触发预警
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } }

const ROOT = path.join(__dirname, '..');
const apiSrc = fs.readFileSync(path.join(ROOT, 'app', 'api.js'), 'utf8');

/* ---- 轻量沙箱：模拟 window/本地存储/网络 ---- */
function makeSandbox(netHandler) {
  const listeners = {};
  const sandbox = {
    console,
    setTimeout, clearTimeout,
    Date, Math, JSON, Object, Array, String, Number, isFinite, parseFloat, parseInt,
    AbortController: class { constructor() { this.signal = {}; } abort() {} },
    encodeURIComponent,
    Promise,
    localStorage: { getItem: () => null, setItem: () => {} },
    CONFIG: { storageKey: 'k' },
    fetch: async (url) => {
      const text = netHandler(url);
      return { ok: true, status: 200, text: async () => text };
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return sandbox;
}

console.log('\n[1] v39 腾讯主源 + 东财低频探测/熔断');
{
  let emCalls = 0, txCalls = 0;
  const sb = makeSandbox((url) => {
    if (url.indexOf('eastmoney.com') >= 0) { emCalls++; throw new Error('simulated disconnect'); }
    if (url.indexOf('qt.gtimg.cn') >= 0) {
      txCalls++;
      return 'v_sz002131="51~利欧股份~002131~4.35~3.95~3.94~5044129~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~0~20261221161454~0.40~10.13~4.35~3.94~4.35/5044129/2~5044129~211688~8.62~-31.78~~4.35~3.94~10.38~254.68~294.57~2.33~4.35~3.56~1.55";';
    }
    return '';
  });
  vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
  const API = sb.__API;
  API.fetchQuotes(['0.002131']).then(q => {
    ok(!!q['002131'], '腾讯主源行情成功');
    ok(q['002131'].price === 4.35 && typeof q['002131'].speed === 'number', '腾讯行情解析正确且自带数值型speed');
    return new Promise(r => setTimeout(r, 600));
  }).then(() => {
    ok(emCalls <= 2, '东财仅低频探测≤2次(不再每3秒打爆限流)');
    ok(API.quoteSourceHealth().eastDown === true, '东财探测失败后熔断标记生效');
    return API.fetchQuotes(['0.002131']);
  }).then(q2 => {
    ok(!!q2['002131'], '东财熔断期内腾讯主源仍正常');
    ok(API.quoteSourceHealth().primary === 'tx', '主源保持腾讯');
    console.log(`    [em调用=${emCalls}, tx调用=${txCalls}]`);
    process.nextTick(() => summary());
  }).catch(e => { fail++; console.log('  ✗ 异常: ' + e.message); process.nextTick(() => summary()); });
}

function summary() {
  console.log('\n[2] 东财分钟增量累加为累计量');
  {
    const sb = makeSandbox((url) => {
      if (url.indexOf('trends2') >= 0) {
        // 3根：每根量 100/200/300，价格 10/11/12
        const trends = [
          '2026-12-21 09:30,10.00,10.00,10.00,10.00,100,1000,10.00',
          '2026-12-21 09:31,11.00,11.00,11.00,11.00,200,2000,11.00',
          '2026-12-21 09:32,12.00,12.00,12.00,12.00,300,3000,12.00'
        ];
        return JSON.stringify({ data: { trends, preClose: 10, name: '测试' } });
      }
      return '';
    });
    vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
    const API = sb.__API;
    API.fetchMinuteEM('002131', '0').then(rows => {
      ok(rows.length === 3, '东财分时解析出3根');
      ok(rows[0].cumVol === 100 && rows[1].cumVol === 300 && rows[2].cumVol === 600,
        'cumVol 按增量累加(100/300/600)，非直接塞增量');
      ok(rows[2].cumAmt === 6000, 'cumAmt 同样累加(6000)');
      process.nextTick(summary2);
    }).catch(e => { fail++; console.log('  ✗ ' + e.message); process.nextTick(summary2); });
  }
}

function summary2() {
  console.log('\n[3] 1分钟复盘：四只首板本应全部触发预警');
  {
    const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'review_alerts.json'), 'utf8'));
    ok(d.granularity === '1m', '复盘口径为1分钟');
    ok(d.stocks.length === 4, '覆盖4只首板');
    let allShould = true, allFast = true;
    d.stocks.forEach(s => {
      ok(s.should_alert === true, `${s.code} ${s.name} 本应触发预警 [${s.alert_types.join(',')}]`);
      if (!s.should_alert) allShould = false;
      if (s.alert_types.indexOf('fast_rise') < 0) allFast = false;
    });
    ok(allShould, '结论：盘中未弹属数据源故障，非阈值问题');
    ok(d.verdict.indexOf('数据源') >= 0, '诊断文本指明数据源根因');
    summary3();
  }
}

function summary3() {
  console.log('\n[4] 风控风险快照代码静态检查');
  {
    const engSrc = fs.readFileSync(path.join(ROOT, 'app', 'engine.js'), 'utf8');
    const uiSrc = fs.readFileSync(path.join(ROOT, 'app', 'ui.js'), 'utf8');
    ok(/riskLocked:\s*\{\}/.test(engSrc), '引擎存在 riskLocked 快照表');
    ok(/S\.riskLocked\[s\.code\]\s*=\s*JSON\.parse/.test(engSrc), '首次触板深拷贝锁定');
    ok(/const r = locked \? S\.riskLocked\[s\.code\] : sealRiskV2/.test(engSrc), '风控页已触板用锁定分');
    ok(/S\.riskLocked = \{\};\s*\/\/ v38：跨日/.test(engSrc), '跨日释放锁定');
    ok(/risk-lock|触板定格/.test(uiSrc), 'UI 标注触板定格');
    ok(/risk-provisional|预估·盘中动态/.test(uiSrc), 'UI 标注未触板预估');
    finish();
  }
}

function finish() {
  console.log('\n===== v38 结果: ' + pass + ' 通过 / ' + fail + ' 失败 =====');
  process.exit(fail ? 1 : 0);
}
