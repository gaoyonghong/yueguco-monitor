/* 德生科技 002908 板块预警效果预览（真实数据，Node vm 复用 v28 引擎逻辑） */
const fs = require('fs'), vm = require('vm'), path = require('path'), https = require('https');
const APP = path.join(__dirname, '..', 'app');
const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';

function get(url) {
  return new Promise((res, rej) => {
    const r = https.get(url, { headers: { 'User-Agent': UA, 'Referer': 'https://quote.eastmoney.com/' }, timeout: 12000 }, resp => {
      let s = ''; resp.on('data', c => s += c); resp.on('end', () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } });
    });
    r.on('timeout', () => r.destroy()); r.on('error', rej);
  });
}
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
const diffOf = j => { const d = j && j.data; const x = d && (d.diff || (d.data && d.data.diff)); return x ? (Array.isArray(x) ? x : Object.values(x)) : []; };
const now = () => Date.now();

// 加载引擎（仅取 buildBoardRemark 纯函数）
const cfgSrc = fs.readFileSync(path.join(APP, 'config.js'), 'utf8');
const CFGc = vm.createContext({ console, Date, Math, JSON });
vm.runInContext(cfgSrc, CFGc);
const CFG = vm.runInContext('CONFIG', CFGc);
function mkStorage() { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; }
const src = fs.readFileSync(path.join(APP, 'engine.js'), 'utf8');
const ctx = {
  console, setTimeout, clearTimeout, Date, Math, JSON, localStorage: mkStorage(), CONFIG: CFG,
  API: { setMinuteCacheTtl: () => {}, getDataSource: () => 'east', fetchKplReasons: () => Promise.resolve({}), fetchBoardList: () => Promise.resolve([]) },
  POOL: [{ code: '002908', name: '德生科技', mkt: '0' }], TDX_BLOCKS: { blocks: [] },
  SellMonitor: { enabled: () => false, check: () => {} }, Notify: undefined, fetch: () => Promise.reject(new Error('no net'))
};
vm.createContext(ctx);
const Eng = vm.runInContext(src + '\n;Engine', ctx);

(async () => {
  const CODE = '002908', SECID = '0.' + CODE;
  console.log('=== 德生科技 002908 板块预警 · 真实数据回放 ===\n');

  // 1) 个股所属板块
  let boards = [];
  try {
    const j = await get('https://push2.eastmoney.com/api/qt/slist/get?spt=3&fltt=2&invt=2&fields=f12,f13,f14,f3,f62&secid=' + SECID + '&pn=1&np=1&pz=60&_=' + now());
    boards = diffOf(j).map(d => ({ code: d.f12, name: d.f14, chg: num(d.f3), mainNet: num(d.f62) })).filter(x => x.code);
    boards.sort((a, b) => b.mainNet - a.mainNet);
  } catch (e) { console.log('所属板块拉取失败', e.message); }
  console.log('【1】所属板块（按主力净流入降序）:', boards.length, '个');
  boards.slice(0, 8).forEach((b, i) => console.log(`   ${i + 1}. ${b.name}(${b.code}) 涨${b.chg}% 主力${(b.mainNet / 1e8).toFixed(2)}亿`));
  if (!boards.length) { console.log('无板块数据，终止'); return; }

  // 2) 当日涨停池（首封时间）
  let ztList = [], ztDate = '';
  try {
    const d = new Date(), t8 = '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    const j = await get('https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=600&sort=fbt:asc&date=' + t8 + '&_=' + now());
    const pool = (j.data && j.data.pool) || [];
    ztDate = String((j.data && j.data.qdate) || t8);
    ztList = pool.map(p => {
      const s = String(p.fbt || '').padStart(6, '0');
      return { code: p.c, name: p.n, firstTime: s.slice(0, 2) + ':' + s.slice(2, 4) + ':' + s.slice(4, 6),
        boards: num(p.lbc), fund: num(p.fund), theme: p.hybk || '', chg: num(p.zdp) };
    });
  } catch (e) { console.log('涨停池拉取失败', e.message); }
  console.log(`\n【2】当日涨停池(${ztDate}):`, ztList.length, '只；德生科技在池内:', ztList.some(z => z.code === CODE) ? '是' : '否');

  // 3) 选主力净流入最高的板块，拉成分股（涨幅前十）+ 市值前三
  const target = boards[0];
  console.log(`\n【3】选定板块「${target.name}」(${target.code}) —— 板块预警主对象`);
  let tops = [], cores = [];
  try {
    const j = await get('https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=10&po=1&fltt=2&invt=2&fid=f3&fs=b:' + target.code + '&fields=f12,f14,f2,f3,f10,f62,f20&_=' + now());
    tops = diffOf(j).map(d => ({ code: d.f12, name: d.f14, price: num(d.f2), chg: num(d.f3), volRatio: num(d.f10), mainNet: num(d.f62), marketCap: num(d.f20) }));
  } catch (e) { console.log('成分股拉取失败', e.message); }
  try {
    const j = await get('https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=3&po=1&fltt=2&invt=2&fid=f20&fs=b:' + target.code + '&fields=f12,f14,f2,f3,f20&_=' + now());
    cores = diffOf(j).map(d => ({ code: d.f12, name: d.f14, price: num(d.f2), chg: num(d.f3), marketCap: num(d.f20) }));
  } catch (e) { console.log('核心市值股拉取失败', e.message); }

  console.log('\n   板块内涨幅前十:');
  tops.forEach((s, i) => console.log(`   ${String(i + 1).padStart(2)}. ${s.name}(${s.code}) ${s.chg >= 0 ? '+' : ''}${s.chg}%  市值${(s.marketCap / 1e8).toFixed(1)}亿  量比${s.volRatio}`));
  console.log('\n   市值前三:', cores.map(c => `${c.name}(${(c.marketCap / 1e8).toFixed(0)}亿)`).join('、'));

  // 4) v28 备注逻辑
  const memberCodes = new Set(tops.map(s => s.code));
  const detail = Eng.buildBoardRemark(target, memberCodes, ztList, cores, 3);
  console.log('\n【4】v28 板块预警备注结果:');
  console.log('   最先涨停:', detail.firstSeal ? `${detail.firstSeal.name}(${detail.firstSeal.code}) ${detail.firstSeal.firstTime}` : '（今日板块内无涨停股）');
  console.log('   核心大市值:', detail.coreText || '（无数据）');
  console.log('   备注文案:', detail.remark || '（无）');

  // 5) 模拟预警条目
  console.log('\n【5】模拟板块预警条目（APP 实际展示）:');
  console.log('   标题:', `${target.name} · 行业板块放量拉升 ${target.chg}%`);
  console.log('   备注:', `板块整体涨幅${target.chg}%、主力净流入${(target.mainNet / 1e8).toFixed(1)}亿，关注板块内核心个股同步机会｜${detail.remark}`);
  console.log('   点击后 → 板块内涨幅前十个股列表（v29 新增）');
  const out = { date: ztDate, target, boards: boards.slice(0, 8), tops, cores, detail, ztCount: ztList.length };
  fs.writeFileSync(path.join(__dirname, 'board_alert_preview.json'), JSON.stringify(out, null, 2), 'utf8');
  console.log('\n已保存 data/board_alert_preview.json');
})();
