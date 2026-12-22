/* ============================================================
 * review.js — 每日复盘引擎（天誉年框架 / 开盘啦维度）
 * 评分模型：情绪温度A(30) + 指数环境B(25) + 板块联动C(25) + 核心强度D(20)
 * 产出：四维评分 + 框架判定 + 联动板块 + 核心个股 + 推荐标的
 * 数据全部来自公开行情接口，仅供技术研究，不构成投资建议。
 * ============================================================ */
const Review = (() => {

  const LS_KEY = 'ygc_review_v1';
  let cache = null;

  function localDate() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function num(v) { const n = parseFloat(v); return isFinite(n) ? n : 0; }
  function round(v, n = 1) { const p = Math.pow(10, n); return Math.round(v * p) / p; }
  function mktOf(code) { return String(code).charAt(0) === '6' ? '1' : '0'; }

  /** 涨停原因归纳：基于题材集群 + 板块表现生成可读逻辑 */
  function genLogic(x, themeClusters, boardRanking) {
    const th = x.theme || '其他';
    const cluster = themeClusters.find(t => t.name === th);
    const board = (boardRanking || []).find(b => b.name === th)
      || (boardRanking || []).find(b => b.name && (b.name.indexOf(th) >= 0 || th.indexOf(b.name) >= 0));
    const parts = [];
    parts.push(th + '概念');
    if (num(x.boards) >= 2) parts.push(num(x.boards) + '连板身位');
    else parts.push('首板启动');
    if (cluster && cluster.count >= 2) parts.push('板块涨停' + cluster.count + '家形成集群');
    if (board) {
      if (num(board.chg) > 0) parts.push('板块涨' + round(num(board.chg), 1) + '%');
      if (num(board.mainNet) > 0) parts.push('主力净流入' + round(num(board.mainNet) / 1e8, 1) + '亿');
    }
    if (num(x.boardCount) === 0) parts.push('一字/秒板未开板');
    else if (num(x.boardCount) <= 2) parts.push('封板结构稳');
    return parts.join('，') + '。';
  }

  /** 涨停原因：题材 + 催化 + 资金行为，简洁一句话 */
  function genReason(x) {
    const b = num(x.boards);
    const early = String(x.firstTime || '') <= '09:35:00';
    let r = (x.theme || '题材') + '驱动';
    if (b >= 3) r += '，高标情绪核心';
    else if (b === 2) r += '，二板卡位';
    else r += '，首板资金试探';
    if (early) r += '，早盘抢筹';
    if (num(x.fund) >= 1e8) r += '，封单' + round(num(x.fund) / 1e8, 1) + '亿';
    return r + '。';
  }

  /** 个股所属板块与今日板块榜交叉，找出联动最紧密的板块 */
  async function findLinkBoard(code, boardRanking) {
    try {
      const boards = await API.fetchStockBoards(code, mktOf(code));
      if (!boards || !boards.length) return '';
      //  crosses: 板块在今日涨幅榜的排名越靠前、主力净额越大，联动越强
      let best = null, bestScore = -1e9;
      boards.forEach(b => {
        const rb = (boardRanking || []).find(r => r.code === b.code || r.name === b.name);
        const chg = rb ? num(rb.chg) : num(b.chg);
        const net = rb ? num(rb.mainNet) : num(b.mainNet);
        const score = chg * 2 + net / 1e8 + num(b.chg) * 0.5;
        if (score > bestScore) { bestScore = score; best = b; }
      });
      return best ? best.name : boards[0].name;
    } catch (e) { return ''; }
  }

  /**
   * 竞价超预期判定（次日竞价动态调用）
   * quotes: { code: {open, prevClose, price, volRatio, amount, chg} }
   * watches: [{code, name, boards, expectOpen(超预期高开阈值%), expectVol(量能倍数)}]
   * 返回 { level, picks, sectors, judgedAt }
   */
  function checkAuction(quotes, watches) {
    quotes = quotes || {};
    watches = watches || [];
    const judged = watches.map(w => {
      const q = quotes[w.code];
      if (!q) return Object.assign({}, w, { verdict: '无数据', openPct: 0, volRatio: 0, amount: 0 });
      const pc = num(q.prevClose);
      const open = num(q.open) || num(q.price);
      const openPct = pc > 0 ? round((open - pc) / pc * 100, 2) : num(q.chg);
      const vol = num(q.volRatio) || 0;
      const amt = num(q.amount);
      const needOpen = num(w.expectOpen) || 3;
      const needVol = num(w.expectVol) || 1.5;
      let verdict = '符合预期';
      if (openPct < -1 || vol > 0 && vol < 0.7) verdict = '不及预期';
      else if (openPct >= needOpen && (vol >= needVol || amt >= 3e7)) verdict = '超预期';
      else if (openPct > 7 && amt < 1e7) verdict = '虚高谨慎'; // 高开但竞价额不足，疑似一日游
      return Object.assign({}, w, {
        verdict, openPct, volRatio: round(vol, 2), amount: amt,
        price: num(q.price)
      });
    });
    const rank = { '超预期': 3, '符合预期': 2, '虚高谨慎': 1, '不及预期': 0, '无数据': -1 };
    const picks = judged.slice().sort((a, b) =>
      (rank[b.verdict] - rank[a.verdict]) || (b.openPct - a.openPct));
    // 按题材聚合超预期板块
    const secMap = {};
    judged.forEach(x => {
      if (x.verdict !== '超预期' && x.verdict !== '符合预期') return;
      const t = x.theme || '其他';
      if (!secMap[t]) secMap[t] = { theme: t, super: 0, ok: 0, stocks: [] };
      if (x.verdict === '超预期') secMap[t].super++; else secMap[t].ok++;
      secMap[t].stocks.push(x);
    });
    const sectors = Object.values(secMap)
      .filter(s => s.super > 0)
      .sort((a, b) => (b.super - a.super) || (b.ok - a.ok));
    const superCount = judged.filter(x => x.verdict === '超预期').length;
    const level = superCount >= 5 ? '竞价强势' : superCount >= 2 ? '竞价偏强'
      : superCount === 1 ? '局部超预期' : '竞价平淡';
    return { level, picks, sectors, judgedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }), superCount };
  }

  /** 从历史缓存取昨日涨停池代码，计算晋级率 */
  function yesterdayCodes() {
    try {
      const all = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      const keys = Object.keys(all).filter(k => k !== localDate()).sort();
      if (!keys.length) return null;
      return (all[keys[keys.length - 1]].ladder || {}).all || null;
    } catch (e) { return null; }
  }

  function save(result) {
    try {
      const all = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      all[result.date] = result;
      // 只保留最近20个交易日复盘
      const keys = Object.keys(all).sort();
      while (keys.length > 20) delete all[keys.shift()];
      localStorage.setItem(LS_KEY, JSON.stringify(all));
    } catch (e) {}
  }

  function loadAll() {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch (e) { return {}; }
  }

  /**
   * 核心：生成今日复盘
   * ctx = { index, majorIndices, stocks(月股池含quotes), indicators, firstboardRecords }
   */
  async function build(ctx, force) {
    ctx = ctx || {};
    // 手动刷新：清空行情TTL缓存，强制拉取最新数据
    if (force && typeof API !== 'undefined' && typeof API.clearCache === 'function') API.clearCache();
    const idx = ctx.index || { price: 0, chg: 0, ma20: 0, above: false };
    const majors = ctx.majorIndices || [];
    const stocks = ctx.stocks || [];
    const indicators = ctx.indicators || {};

    // ===== 并行拉取复盘数据 =====
    const [ladderRes, breadthRes, boardInd, boardCon] = await Promise.all([
      API.fetchLimitUpLadder().catch(() => ({ date: localDate(), list: [], source: 'none' })),
      API.fetchBreadth().catch(() => ({ up: null, down: null, limitUp: null, limitDown: null })),
      API.fetchBoardList('industry', 60).catch(() => []),
      API.fetchBoardList('concept', 80).catch(() => [])
    ]);

    const pool = (ladderRes && ladderRes.list) || [];
    const totalZT = pool.length;                       // 涨停家数
    const maxBoards = pool.reduce((m, x) => Math.max(m, num(x.boards)), 0); // 最高连板
    const lianStocks = pool.filter(x => num(x.boards) >= 2);

    // 连板梯队完整度：2板/3板/4板+是否都有人
    const ladderBuckets = { b2: 0, b3: 0, b4: 0 };
    lianStocks.forEach(x => {
      const b = num(x.boards);
      if (b === 2) ladderBuckets.b2++;
      else if (b === 3) ladderBuckets.b3++;
      else if (b >= 4) ladderBuckets.b4++;
    });
    const ladderLayers = [ladderBuckets.b2, ladderBuckets.b3, ladderBuckets.b4].filter(n => n > 0).length;
    const ladderFull = clamp(ladderLayers / 3, 0, 1); // 0~1

    // 晋级率：今日连板数 / 昨日涨停数
    const yCodes = yesterdayCodes();
    let promoRate = null;
    if (yCodes && yCodes.length) {
      promoRate = lianStocks.filter(x => yCodes.indexOf(x.code) >= 0).length / yCodes.length;
    }

    // 封板质量：早盘封板占比 + 平均封单 + 平均开板次数
    const earlySeal = pool.filter(x => {
      const t = String(x.firstTime || '').slice(0, 2);
      return t && num(t) <= 10 && String(x.firstTime).slice(3) <= '30';
    }).length;
    const avgFund = pool.length ? pool.reduce((s, x) => s + num(x.fund), 0) / pool.length : 0;
    const avgOpen = pool.length ? pool.reduce((s, x) => s + num(x.boardCount), 0) / pool.length : 0;

    // ===== A 情绪温度（满分30）=====
    const ztScore = clamp(totalZT / 70 * 10, 0, 10);                 // 涨停家数 0-10
    const heightScore = clamp(maxBoards / 7 * 8, 0, 8);              // 最高板 0-8
    const ladderScore = ladderFull * 6;                              // 梯队完整 0-6
    const promoScore = promoRate == null ? 3 : clamp(promoRate / 0.5 * 6, 0, 6); // 晋级率 0-6
    const qualityScore = clamp((earlySeal / Math.max(totalZT, 1)) * 4 + (avgOpen <= 0.5 ? 2 : avgOpen <= 1 ? 1 : 0), 0, 6); // 封板质量 0-6
    const scoreA = round(ztScore + heightScore + ladderScore + promoScore + qualityScore, 1);

    // ===== B 指数环境（满分25）=====
    const idxUp = majors.filter(x => num(x.chg) > 0).length;
    const idxResonance = idxUp / Math.max(majors.length, 1);          // 指数共振 0-1
    const maScore = idx.above ? 10 : (idx.ma20 && idx.price > idx.ma20 * 0.99 ? 5 : 0); // 站上20日线 0-10
    const resonanceScore = idxResonance * 8;                         // 多指数共振 0-8
    const chgScore = clamp(idx.chg / 1.5 * 4, -2, 4);                // 上证涨幅 0-4(可负)
    const breadthScore = breadthRes && (breadthRes.up + breadthRes.down) > 0
      ? clamp(breadthRes.up / (breadthRes.up + breadthRes.down) * 3, 0, 3) : 1.5;
    const scoreB = round(clamp(maScore + resonanceScore + chgScore + breadthScore, 0, 25), 1);

    // ===== C 板块联动（满分25）=====
    // 涨停按题材聚类
    const themeMap = {};
    pool.forEach(x => {
      const th = x.theme || '其他';
      if (!themeMap[th]) themeMap[th] = { name: th, count: 0, stocks: [], boards: 0 };
      themeMap[th].count++;
      themeMap[th].boards = Math.max(themeMap[th].boards, num(x.boards));
      themeMap[th].stocks.push(x);
    });
    const themeClusters = Object.values(themeMap).sort((a, b) => b.count - a.count || b.boards - a.boards);

    // 板块榜：涨幅 + 主力净流入 + 联动率
    const allBoards = (boardCon || []).concat(boardInd || []);
    const boardRank = allBoards.slice().sort((a, b) => num(b.chg) - num(a.chg)).slice(0, 30);
    // 联动板块 = 涨幅为正 且 主力净流入为正 且 有涨停集群
    const linkBoards = boardRank.filter(b => num(b.chg) > 0 && num(b.mainNet) > 0).map(b => {
      const cluster = themeClusters.find(t => b.name.indexOf(t.name) >= 0 || t.name.indexOf(b.name) >= 0);
      return {
        name: b.name, code: b.code, chg: round(num(b.chg), 2),
        mainNet: num(b.mainNet), ztCount: cluster ? cluster.count : 0,
        upCount: num(b.upCount), downCount: num(b.downCount),
        linkRate: (num(b.upCount) + num(b.downCount)) > 0
          ? round(num(b.upCount) / (num(b.upCount) + num(b.downCount)) * 100, 0) : 0,
        withIndex: (idx.chg >= 0 && num(b.chg) > 0) ? '同向' : ((idx.chg < 0 && num(b.chg) > 0) ? '逆势' : '背离')
      };
    }).sort((a, b) => (b.ztCount * 10 + b.chg) - (a.ztCount * 10 + a.chg));

    const topClusterCount = themeClusters.length ? themeClusters[0].count : 0;
    const clusterScore = clamp(topClusterCount / 6 * 10, 0, 10);      // 最强题材涨停集群 0-10
    const linkCount = linkBoards.filter(b => b.ztCount >= 2).length;
    const linkScore = clamp(linkCount / 3 * 8, 0, 8);                 // 有联动的板块数 0-8
    const flowScore = linkBoards.length && num(linkBoards[0].mainNet) > 0 ? 7 : (linkBoards.length ? 4 : 0); // 资金流入 0-7
    const scoreC = round(clamp(clusterScore + linkScore + flowScore, 0, 25), 1);

    // ===== D 核心强度（满分20）=====
    // 核心票 = 最高身位 + 早盘封板 + 大封单 + 题材属于最强集群
    const topThemes = themeClusters.slice(0, 3).map(t => t.name);
    const coreCandidates = pool.map(x => {
      const inTopTheme = topThemes.some(t => (x.theme || '').indexOf(t) >= 0 || t.indexOf(x.theme || '') >= 0);
      const early = num(String(x.firstTime || '99:00:00').slice(0, 2)) <= 10 ? 1 : 0;
      const s = num(x.boards) * 3 + (inTopTheme ? 3 : 0) + early * 2
        + clamp(num(x.fund) / 1e8, 0, 3) + (num(x.boardCount) === 0 ? 2 : 0);
      return Object.assign({}, x, { score: round(s, 1), inTopTheme });
    }).sort((a, b) => b.score - a.score);
    const topCore = coreCandidates.slice(0, 10);
    const coreScore = maxBoards >= 4 ? 20 : (maxBoards === 3 ? 16 : (maxBoards === 2 ? 11 : 6));
    const scoreD = round(coreScore, 1);

    // ===== 综合评分与框架判定 =====
    const total = round(scoreA + scoreB + scoreC + scoreD, 1);
    let level, levelCls, position, framework, action;
    if (total >= 75) {
      level = '赚钱效应强'; levelCls = 'hot'; position = '6-8成';
      framework = idx.above && idxResonance >= 0.5 ? '指数行情框架' : '情绪周期题材框架';
      action = '顺势核心，等右侧确认后介入，持股待涨';
    } else if (total >= 60) {
      level = '偏暖'; levelCls = 'warm'; position = '4-6成';
      framework = lianStocks.length >= 4 ? '情绪周期题材框架' : (idx.above ? '指数行情框架' : '混合（谨慎）');
      action = '分仓做最强主线核心，等回封/均线买点';
    } else if (total >= 45) {
      level = '中性震荡'; levelCls = 'neutral'; position = '2-3成';
      framework = '结构性行情（轻仓）';
      action = '只做最强主线身位票，快进快出';
    } else if (total >= 30) {
      level = '偏冷'; levelCls = 'cool'; position = '0-1成';
      framework = '观望（等待拐点）';
      action = '情绪冰点或指数破位，等缩量杀不动后的右侧拐点';
    } else {
      level = '冰点/退潮'; levelCls = 'cold'; position = '空仓';
      framework = '空仓防守';
      action = '保本金为主，等恐慌盘后的确定性拐点';
    }

    // ===== 月股池推荐标的（在池内且符合"低位+站上均线+当日强势"）=====
    const poolCodes = {};
    stocks.forEach(s => { poolCodes[s.code] = s; });
    const inPoolLadder = pool.filter(x => poolCodes[x.code]);
    const recommend = inPoolLadder.map(x => {
      const ind = indicators[x.code] || {};
      const pos60 = num(ind.pos60) || 50;
      const bias = num(ind.bias) || 0;
      const s = num(x.boards) * 3 + (pos60 < 30 ? 3 : (pos60 < 60 ? 1 : 0))
        + (bias < 5 ? 2 : 0) + clamp(num(x.fund) / 1e8, 0, 3)
        + (num(x.boardCount) === 0 ? 2 : 0);
      return {
        code: x.code, name: poolCodes[x.code].name || x.name,
        boards: num(x.boards), firstTime: x.firstTime, fund: num(x.fund),
        pos60: round(pos60, 0), bias: round(bias, 1),
        reason: (num(x.boards) >= 2 ? '连板身位' : '首板') + ' · 60日分位' + round(pos60, 0) + '%'
          + (bias < 5 ? ' · 乖离低' : ''),
        score: round(s, 1)
      };
    }).sort((a, b) => b.score - a.score).slice(0, 6);

    // ===== 核心前10个股：炒作逻辑 + 次日预期（三档锚点）=====
    // 竞价预期锚点：身位越高，超预期门槛越高（高标需更强竞价才算超预期）
    const coreTop10 = topCore.map((x, i) => {
      const b = num(x.boards);
      // 超预期高开阈值：首板>3%，2板>4%，高标>5%
      const expectOpen = b >= 3 ? 5 : (b === 2 ? 4 : 3);
      const expectVol = b >= 3 ? 2 : 1.5; // 量能倍数门槛
      return {
        rank: i + 1, code: x.code, name: x.name, boards: b,
        firstTime: x.firstTime, fund: num(x.fund), theme: x.theme || '其他',
        boardCount: num(x.boardCount), score: x.score, inTopTheme: x.inTopTheme,
        logic: genLogic(x, themeClusters, boardRank),
        reason: genReason(x),
        expect: {
          superOpen: expectOpen, superVol: expectVol,
          acceptLow: -1,        // 低于-1%视为不及预期
          text: '超预期:高开≥' + expectOpen + '%且量能≥' + expectVol + '倍；符合:-1%~+' + expectOpen + '%；不及:低开<-1%或缩量<70%'
        }
      };
    });

    // 竞价观察核心股：取核心前10 + 明日需盯的强势首板（早盘、大封单）
    const auctionWatch = coreTop10.slice(0, 10).map(x => ({
      code: x.code, name: x.name, boards: x.boards, theme: x.theme,
      expectOpen: x.expect.superOpen, expectVol: x.expect.superVol,
      reason: x.reason
    }));

    // ===== 次日交易策略（基于情绪周期：上升期/下行期六类标准动作）=====
    const upCycle = total >= 60 || (lianStocks.length >= 4 && Number(promoRate || 0) >= 0.3);
    const cycleName = upCycle ? '情绪上升期' : (total < 45 ? '退潮/下行期' : '分歧震荡期');
    let nextDayStrategy;
    if (upCycle) {
      nextDayStrategy = {
        cycle: cycleName, tone: '积极', maxPos: position,
        rules: [
          { k: '符合预期', v: '观察3-5分钟，等拉升无力或炸板回落再走，不急于格局。' },
          { k: '不及预期', v: '等反抽0轴或-1%内减亏取关；开盘首笔向下瀑布则跟随抢跑。' },
          { k: '超预期', v: '竞价加1/3仓，余仓5分钟不破分时均线或涨停则格局到尾盘；炸板/破均线离场。' }
        ],
        focus: '优先最强主线（' + (themeClusters[0] ? themeClusters[0].name : '待定') + '）的身位核心，竞价抢筹重点关照。'
      };
    } else if (total < 45) {
      nextDayStrategy = {
        cycle: cycleName, tone: '防守', maxPos: position,
        rules: [
          { k: '符合预期', v: '竞价直接取关，不恋战。' },
          { k: '不及预期', v: '竞价核按钮，杜绝幻想。' },
          { k: '超预期', v: '仅当先手卖给后手的脉冲：9:35前不能二次封板则全部取关；回封量≥首封80%才考虑1/4仓做T。' }
        ],
        focus: '退潮期只做低位首板/二板竞价机会，不接高位加速；先保本金。'
      };
    } else {
      nextDayStrategy = {
        cycle: cycleName, tone: '谨慎', maxPos: position,
        rules: [
          { k: '符合预期', v: '低吸性价比优于追高，设好可承受回撤。' },
          { k: '不及预期', v: '减仓观望，等板块分歧转一致的右侧信号。' },
          { k: '超预期', v: '仅主线龙头+实质利好参与，仓位≤1/3，快进快出。' }
        ],
        focus: '分歧市只做辨识度最高的核心，后排与无联动个股不碰。'
      };
    }

    // ===== 观察标的：核心股 + 待观察强势首板，含涨停原因与联动板块 =====
    const watchBase = topCore.slice(0, 6);
    const watchlist = watchBase.map((x, i) => ({
      code: x.code, name: x.name, boards: num(x.boards), theme: x.theme || '其他',
      reason: genReason(x), logic: genLogic(x, themeClusters, boardRank),
      linkBoard: '', // 异步填充
      focus: num(x.boards) >= 2 ? '看能否弱转强/晋级，竞价量能是关键'
        : '看能否一进二，需板块联动配合'
    }));

    const result = {
      date: localDate(),
      ts: Date.now(),
      source: ladderRes.source || 'none',
      scores: { A: scoreA, B: scoreB, C: scoreC, D: scoreD, total },
      detail: {
        totalZT, limitDown: num(breadthRes && breadthRes.limitDown),
        upBreadth: num(breadthRes && breadthRes.up), downBreadth: num(breadthRes && breadthRes.down),
        maxBoards, ladderBuckets, promoRate: promoRate == null ? null : round(promoRate * 100, 0),
        earlySeal, avgFund: Math.round(avgFund), avgOpen: round(avgOpen, 2)
      },
      level, levelCls, position, framework, action,
      ladder: { all: pool.map(x => x.code), lian: lianStocks },
      themes: themeClusters.slice(0, 6),
      linkBoards: linkBoards.slice(0, 8),
      coreStocks: coreTop10,
      recommend,
      nextDayStrategy,
      auctionWatch,
      watchlist,
      majors: majors.map(x => ({ name: x.name, chg: round(num(x.chg), 2) })),
      index: { price: round(idx.price, 2), chg: round(idx.chg, 2), ma20: round(idx.ma20, 2), above: idx.above }
    };

    // 异步填充观察标的的"联动最紧密板块"（不阻塞主流程，失败回退题材名）
    if (typeof API.mapLimit === 'function') {
      await API.mapLimit(watchlist, 4, async (w) => {
        const lb = await findLinkBoard(w.code, boardRank);
        w.linkBoard = lb || w.theme;
      });
    } else {
      await Promise.all(watchlist.map(async (w) => {
        w.linkBoard = (await findLinkBoard(w.code, boardRank)) || w.theme;
      }));
    }

    cache = result;
    save(result);
    return result;
  }

  function latest() {
    if (cache) return cache;
    const all = loadAll();
    const keys = Object.keys(all).sort();
    return keys.length ? all[keys[keys.length - 1]] : null;
  }

  return { build, latest, loadAll, checkAuction };
})();
