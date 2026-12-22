/* v40 回归：
 * 1) 腾讯自算 speed 为唯一权威涨速，东财 f22 不再覆盖
 * 2) 东财低频探测只打单只基准股，不打全池
 * 3) 腾讯分时缓存预热，首帧即可产出涨速
 * 4) 复盘跌停数取东财权威跌停池 tc（修复 clist pz=6000 被截断为100条导致恒为0）
 * 5) 新浪跌幅榜兜底 / 未知返回 null 不误报 0
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } }
const ROOT = path.join(__dirname, '..');
const apiSrc = fs.readFileSync(path.join(ROOT, 'app', 'api.js'), 'utf8');
const reviewSrc = fs.readFileSync(path.join(ROOT, 'app', 'review.js'), 'utf8');
const uiSrc = fs.readFileSync(path.join(ROOT, 'app', 'ui.js'), 'utf8');

function makeSandbox(netHandler) {
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Object, Array, String, Number, Boolean, isFinite, parseFloat, parseInt,
    AbortController: class { constructor() { this.signal = {}; } abort() {} },
    encodeURIComponent, decodeURIComponent, Promise, RegExp, Error,
    localStorage: { getItem: () => null, setItem: () => {} },
    CONFIG: { storageKey: 'k' },
    fetch: async (url) => {
      const text = netHandler(String(url));
      return { ok: true, status: 200, text: async () => text };
    }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return sandbox;
}

function txLine(price, hhmmss) {
  const p = new Array(50).fill('0');
  p[0] = '51'; p[1] = '融发核电'; p[2] = '002366'; p[3] = String(price);
  p[4] = '4.97'; p[5] = '4.94'; p[6] = '100';
  p[30] = hhmmss; p[31] = '0.00'; p[32] = '10.06'; p[33] = '5.47';
  p[34] = '4.85'; p[36] = '100'; p[37] = '50'; p[38] = '1.0'; p[49] = '2.91';
  return 'v_sz002366="' + p.join('~') + '";';
}

console.log('\n[1] 腾讯自算 speed 不被东财 f22 覆盖 + 单股低频探测');
{
  const urls = [];
  let step = -1;
  const times = ['20261222102500', '20261222102530', '20261222102600', '20261222102630', '20261222102700'];
  const prices = [4.88, 4.88, 4.93, 4.98, 5.28];
  const sb = makeSandbox(url => {
    urls.push(url);
    if (url.indexOf('qt.gtimg.cn') >= 0) return txLine(prices[++step], times[step] || times[times.length - 1]);
    if (url.indexOf('getTopicZTPool') >= 0) return JSON.stringify({ data: { qdate: 20261222, tc: 32, pool: [{ c: '603360', n: '百傲化学' }] } });
    if (url.indexOf('ulist.np') >= 0) return JSON.stringify({ data: { diff: [{ f12: '000001', f22: 9.99 }] } });
    return '';
  });
  vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
  const API = sb.__API;
  (async () => {
    const speeds = [];
    for (let i = 0; i < prices.length; i++) {
      const q = await API.fetchQuotes(['0.002366']);
      speeds.push(q['002366'].speed);
    }
    await new Promise(r => setTimeout(r, 30));
    console.log('    speed序列:', speeds.join(', '));
    ok(speeds[speeds.length - 1] >= 0.5, '腾讯自算 speed 达候选门槛(>=0.5)');
    ok(speeds[speeds.length - 1] < 9, '东财 f22=9.99 未覆盖腾讯自算 speed');
    const emProbes = urls.filter(u => u.indexOf('ulist.np') >= 0);
    ok(emProbes.length === 1, '低频探测东财只发1次(60秒窗口内)');
    ok(emProbes.every(u => decodeURIComponent(u).indexOf('secids=1.000001') >= 0), '东财探测仅用单股基准，不打全池129只');
    ok(API.quoteSourceHealth().speedSource === 'tx_calc', '健康状态标注涨速源=腾讯自算');
    ok(API.quoteSourceHealth().primary === 'tx', '行情主源保持腾讯');
    summary2();
  })().catch(e => { fail++; console.log('  ✗ 异常: ' + e.message); summary2(); });
}

function summary2() {
  console.log('\n[2] 腾讯分时缓存预热：首帧即有涨速');
  {
    const sb = makeSandbox(url => {
      if (url.indexOf('qt.gtimg.cn') >= 0) return txLine(5.28, '20261222102700');
      return '';
    });
    vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
    const API = sb.__API;
    // 预置腾讯1分钟分时缓存（3根bar：5.00 / 5.05 / 5.12）
    const key = 'm_sz002366';
    sb.cache = sb.cache || {};
    // 通过 fetchMinuteTX 自然填充缓存
    sb.fetch = async (url) => {
      if (url.indexOf('minute/query') >= 0) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ data: { sz002366: { data: { data: [
          '1024 5.00 100 500', '1025 5.05 200 1010', '1026 5.12 300 1536'
        ] } } } }) };
      }
      return { ok: true, status: 200, text: async () => txLine(5.28, '20261222102700') };
    };
    API.fetchMinute('002366', '0', 'tx').then(() => API.fetchQuotes(['0.002366'])).then(q => {
      const sp = q['002366'].speed;
      ok(typeof sp === 'number' && sp > 0.5, '首帧即有正涨速（预热生效）: ' + sp);
      summary3();
    }).catch(e => { fail++; console.log('  ✗ ' + e.message); summary3(); });
  }
}

function summary3() {
  console.log('\n[3] 复盘跌停数：东财权威跌停池 tc + 板块汇总涨跌家数');
  {
    const sb = makeSandbox(url => {
      if (url.indexOf('getTopicDTPool') >= 0) {
        return JSON.stringify({ data: { qdate: 20261222, tc: 22, pool: [
          { c: '000656', n: '金科股份', zdp: -10.87 }, { c: '000926', n: '福星股份', zdp: -10.39 }
        ] } });
      }
      if (url.indexOf('getTopicZTPool') >= 0) {
        return JSON.stringify({ data: { qdate: 20261222, tc: 32, pool: new Array(32).fill(0).map((_, i) => ({ c: '60' + String(1000 + i), n: '涨停' + i })) } });
      }
      if (url.indexOf('clist/get') >= 0 && url.indexOf('fs=m:90') >= 0) {
        return JSON.stringify({ data: { diff: [{ f12: 'BK001', f104: 18, f105: 22, f106: 2 }, { f12: 'BK002', f104: 12, f105: 8, f106: 1 }] } });
      }
      if (url.indexOf('qt.gtimg.cn') >= 0) return txLine(5.28, '20261222102700');
      return '';
    });
    vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
    const API = sb.__API;
    API.fetchBreadth().then(b => {
      console.log('    breadth:', JSON.stringify(b));
      ok(b.limitDown === 22, '跌停家数=22（东财跌停池 tc，非0）');
      ok(b.limitDownSource === '东财跌停池', '跌停数据来源标注正确');
      ok(b.limitUp === 32, '涨停家数=32（涨停梯队）');
      ok(b.up === 30 && b.down === 30 && b.flat === 3, '涨跌家数由行业板块汇总(30/30/3)');
      ok(!/\?pn=1&pz=6000/.test(apiSrc), '旧版 pz=6000 截断请求已移除');
      summary4();
    }).catch(e => { fail++; console.log('  ✗ ' + e.message); summary4(); });
  }
}

function summary4() {
  console.log('\n[4] 兜底与空值语义');
  {
    // 东财池断，新浪跌幅榜兜底
    const sb = makeSandbox(url => {
      if (url.indexOf('getTopicDTPool') >= 0) throw new Error('em down');
      if (url.indexOf('getTopicZTPool') >= 0) throw new Error('em down');
      if (url.indexOf('clist/get') >= 0) throw new Error('em down');
      if (url.indexOf('Market_Center.getHQNodeData') >= 0) {
        const asc = url.indexOf('asc=1') >= 0;
        const rows = asc
          ? [ { symbol: 'sz000656', code: '000656', name: '金科股份', changepercent: '-10.87' },
              { symbol: 'sh600537', code: '600537', name: '*ST亿晶', changepercent: '-10.42' },
              { symbol: 'sh600000', code: '600000', name: '浦发银行', changepercent: '-1.2' } ]
          : [ { symbol: 'sz301268', code: '301268', name: '铭利达', changepercent: '20' } ];
        return JSON.stringify(rows);
      }
      return '';
    });
    vm.runInContext(apiSrc + '\nthis.__API = API;', sb);
    sb.__API.fetchBreadth().then(b => {
      ok(b.limitDown === 2, '东财池失效时新浪跌幅榜兜底统计跌停=2');
      ok(b.limitDownSource === '新浪跌幅榜', '兜底来源标注正确');
      ok(b.up === null && b.down === null, '涨跌家数未知时返回 null 而非 0');
      ok(/d\.limitDown == null \? '—' : d\.limitDown/.test(uiSrc), 'UI 空值显示 —，不误报0');
      ok(/up: null, down: null, limitUp: null, limitDown: null/.test(reviewSrc), 'review.js 失败回退为 null');
      finish();
    }).catch(e => { fail++; console.log('  ✗ ' + e.message); finish(); });
  }
}

function finish() {
  console.log('\n===== v40 结果: ' + pass + ' 通过 / ' + fail + ' 失败 =====');
  process.exit(fail ? 1 : 0);
}
