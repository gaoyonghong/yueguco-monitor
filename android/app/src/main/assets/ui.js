/* ============================================================
 * ui.js — 界面渲染
 * ============================================================ */
const UI = (() => {

  const $ = id => document.getElementById(id);
  let currentFilter = 'all';
  let poolSort = 'chg';
  let searchText = '';
  let currentLogFilter = 'all';
  let lastPoolFingerprint = '';   // 股池重绘优化：数据无变化则跳过
  let logRenderTick = 0;          // 日志页渲染节流
  const HOME_SELL_KEY = 'ygc_home_sell_mode';
  let homeSellMode = 'auto';
  try { homeSellMode = localStorage.getItem(HOME_SELL_KEY) || 'auto'; } catch (e) {}

  const LEVEL_ICO = { critical: '板', warning: '↗', system: '✓' };
  const LEVEL_NAME = { critical: '涨停预警', warning: '快速拉升', system: '系统信号' };

  function fmt(v, n = 2) {
    if (v == null || isNaN(v)) return '--';
    return Number(v).toFixed(n);
  }
  function signCls(v) { return v > 0 ? 'up' : (v < 0 ? 'down' : ''); }
  function sign(v, n = 2) { return (v > 0 ? '+' : '') + fmt(v, n); }

  /* ---------- 大盘 ---------- */
  function renderIndex(idx) {
    $('idxPrice').textContent = fmt(idx.price);
    $('idxPrice').className = 'index-price ' + signCls(idx.chg);
    $('idxChg').textContent = sign(idx.chg) + '%';
    $('idxChg').className = 'index-chg ' + signCls(idx.chg);
    $('idxMa').textContent = fmt(idx.ma20);
    $('idxAbove').textContent = idx.ma20 ? (idx.above ? '是' : '否') : '--';
    $('idxAbove').className = idx.above ? 'up' : 'down';
    $('idxUp').textContent = idx.up ? '是' : '否';
    $('idxUp').className = idx.up ? 'up' : 'down';

    const badge = $('indexBadge');
    if (!idx.price) { badge.textContent = '加载中'; badge.className = 'badge'; }
    else if (idx.ok) { badge.textContent = '环境良好'; badge.className = 'badge ok'; }
    else { badge.textContent = '环境不佳'; badge.className = 'badge no'; }

    const note = $('envNote');
    if (idx.ok) {
      note.className = 'env-note good';
      note.textContent = '✓ 大盘前置条件满足：' + (idx.above ? '站上20日线' : '未站上20日线(增强项已关)')
        + '、涨幅' + sign(idx.chg) + '%。重点关注月股池内低位股的快速拉升。';
    } else {
      note.className = 'env-note bad';
      const reasons = [];
      if (!idx.above && Engine.state.rules.market_above_ma20) reasons.push('未站上20日线');
      if (!idx.up && Engine.state.rules.market_up_05) reasons.push('涨幅未达0.5%');
      note.textContent = '✗ 大盘前置不满足（' + (reasons.join('、') || '条件未开') + '）。按系统B纪律应空仓观望，不新开仓。';
    }
  }

  /* ---------- 四大指数 ---------- */
  function renderMajorIndices(list) {
    if (!list || !list.length) return;
    list.forEach(m => {
      const el = document.querySelector('.major-item[data-code="' + m.code + '"]');
      if (!el) return;
      const p = el.querySelector('.mj-price'), c = el.querySelector('.mj-chg');
      if (p) { p.textContent = fmt(m.price); p.className = 'mj-price ' + signCls(m.chg); }
      if (c) { c.textContent = sign(m.chg) + '%'; c.className = 'mj-chg ' + signCls(m.chg); }
    });
  }

  /* ---------- 板块监控 ---------- */
  let boardType = 'industry';
  let lastBoardFingerprint = '';
  function setBoardType(t) { boardType = t; lastBoardFingerprint = ''; }
  function renderBoards(s) {
    const list = (s.boardWatch && s.boardWatch[boardType]) || [];
    const fp = boardType + '|' + list.map(b => b.code + ':' + b.chg).join(',');
    const page = document.getElementById('page-boards');
    const visible = page && page.classList.contains('active');
    if (!visible || fp === lastBoardFingerprint) return;
    lastBoardFingerprint = fp;
    const status = $('boardStatus');
    const typeName = boardType === 'industry' ? '行业' : (boardType === 'concept' ? '概念' : '开盘啦题材');
    if (status) status.textContent = list.length ? '已加载 ' + list.length + ' 个' + typeName + '板块 · 每60秒刷新' : '板块数据加载中…';
    const el = $('boardList');
    if (!el) return;
    if (!list.length) { el.innerHTML = '<div class="empty">' + (boardType === 'kpl' ? '开盘啦题材数据加载中…需APP内运行' : '板块数据加载中…') + '</div>'; return; }
    el.innerHTML = list.slice(0, 30).map((b, i) => {
      if (boardType === 'kpl') {
        const stocks = (b.topStocks || []).map(s => s.name).join('、');
        return '<div class="board-item" data-board="' + esc(b.code) + '" data-bname="' + esc(b.name) + '" style="cursor:pointer">'
          + '<div class="board-rank">' + (i + 1) + '</div>'
          + '<div class="board-info"><b>' + esc(b.name) + '</b><small>涨停' + (b.count || 0) + '只' + (stocks ? ' · ' + esc(stocks) : '') + (b.reason ? '<br>催化：' + esc(b.reason) : '') + '</small></div>'
          + '<div class="board-chg up">' + (b.count || 0) + '板</div>'
          + '</div>';
      }
      const net = b.mainNet / 1e8;
      // v28：板块内最先涨停股 + 核心大市值股备注
      let detailLine = '';
      if (b.firstSeal) detailLine += '首封 ' + esc(b.firstSeal.name) + ' ' + esc(b.firstSeal.firstTime) + (b.firstSeal.boards > 1 ? ' ' + b.firstSeal.boards + '板' : '');
      if (b.cores && b.cores.length) {
        const cs = b.cores.map(c => esc(c.name)).join('、');
        detailLine += (detailLine ? '<br>' : '') + '核心 ' + cs;
      }
      // v30：联动核心个股（当日同步放量上涨的成分股）
      if (b.linkedCores && b.linkedCores.length) {
        const ls = b.linkedCores.map(c => esc(c.name) + ' ' + sign(c.chg, 1) + '%').join('、');
        detailLine += (detailLine ? '<br>' : '') + '联动核心 ' + b.linkedCores.length + '只：' + ls;
      }
      return '<div class="board-item" data-board="' + esc(b.code) + '" data-bname="' + esc(b.name) + '" style="cursor:pointer">'
        + '<div class="board-rank">' + (i + 1) + '</div>'
        + '<div class="board-info"><b>' + esc(b.name) + '</b><small>主力净流入 ' + (net >= 0 ? '+' : '') + net.toFixed(1) + '亿 · 涨' + (b.upCount || 0) + '/跌' + (b.downCount || 0) + (detailLine ? '<br>' + detailLine : '') + '</small></div>'
        + '<div class="board-chg ' + signCls(b.chg) + '">' + sign(b.chg) + '%</div>'
        + '</div>';
    }).join('');
  }

  /* ---------- 预警 ---------- */
  function alertHTML(a) {
    const ico = LEVEL_ICO[a.level] || '•';
    // 仅板块级预警(board_industry/concept/kpl)走板块弹层；
    // board_sync / board_core_sync 是个股板块联动信号，不能当板块代码点开
    const isBoard = /^board_(industry|concept|kpl)$/.test(a.type || '');
    const riseInfo = (a.rise && (a.rise.r3 != null || a.rise.r5 != null))
      ? '<span>3分 ' + sign(a.rise.r3, 1) + '%</span><span>5分 ' + sign(a.rise.r5, 1) + '%</span>' : '';
    // v30：个股板块联动类预警展示「联动核心个股」（板块级预警的备注已在 tip 内）
    const linkedChips = (!isBoard && a.linkedCores && a.linkedCores.length)
      ? '<div class="alert-linked"><span class="lk-title">联动核心</span>'
        + a.linkedCores.map(x => '<span class="lk-chip" data-code="' + esc(x.code) + '" data-name="' + esc(x.name) + '">'
          + esc(x.name) + ' <b class="' + signCls(x.chg) + '">' + sign(x.chg, 1) + '%</b>'
          + '<small>量比' + (x.volRatio || 0).toFixed(1) + '</small></span>').join('')
        + '</div>' : '';
    const sr = a.sealRisk;
    const riskBadge = sr
      ? '<span class="seal-risk ' + sr.level + '">' + (sr.level === 'high' ? '⚠' : '') + esc(sr.label) + ' ' + sr.score + '分</span>'
      : '';
    // v29：板块类预警点击 → 打开板块涨幅前十弹层（不当个股跳分时）
    const boardAttr = isBoard
      ? ' data-boardcode="' + esc(a.code) + '" data-boardname="' + esc(a.name) + '" data-boardtype="' + esc(a.type) + '"'
      : '';
    return '<div class="alert-item ' + a.level + (isBoard ? ' board-alert' : '') + '" data-code="' + esc(a.code) + '" data-name="' + esc(a.name) + '"' + boardAttr + '>'
      + '<div class="alert-ico ' + a.level + '">' + ico + '</div>'
      + '<div class="alert-body">'
      + '<div class="alert-top"><span class="alert-name">' + esc(a.name) + ' <small style="color:var(--dim);font-weight:400">' + a.code + '</small></span><span class="alert-time">' + a.time + '</span></div>'
      + '<div class="alert-label">' + esc(a.label) + '</div>'
      + (riskBadge ? '<div class="alert-risk">' + riskBadge + '</div>' : '')
      + '<div class="alert-meta"><span>' + fmt(a.price) + '</span><span class="' + signCls(a.chg) + '">' + sign(a.chg) + '%</span>'
      + (a.pos60 != null ? '<span>分位' + fmt(a.pos60, 0) + '%</span>' : '') + riseInfo + '</div>'
      + linkedChips
      + (a.tip ? '<div class="alert-tip">' + esc(a.tip) + '</div>' : '')
      + (isBoard ? '<div class="alert-board-hint">▸ 点击查看板块涨幅前十个股</div>' : '')
      + '</div></div>';
  }

  function renderAlerts(alerts) {
    const feed = $('alertFeed');
    const list = $('alertList');
    if (!alerts.length) {
      feed.innerHTML = '<div class="empty">启动监控后，预警将实时出现在这里</div>';
      list.innerHTML = '<div class="empty">暂无预警记录</div>';
      $('tabAlertBadge').classList.remove('show');
      return;
    }
    feed.innerHTML = alerts.slice(0, 12).map(alertHTML).join('');
    const filtered = currentFilter === 'all' ? alerts : alerts.filter(a => a.level === currentFilter);
    list.innerHTML = filtered.length ? filtered.map(alertHTML).join('') : '<div class="empty">该类别暂无预警</div>';
    const recent = alerts.some(a => Date.now() - a.ts < 120000);
    $('tabAlertBadge').classList.toggle('show', recent);
  }

  /* ---------- 股池 ---------- */
  function renderPool(stocks) {
    // 性能优化：仅在可见页且数据指纹变化时重绘（避免每5秒全量重建125行DOM）
    const page = document.getElementById('page-pool');
    const visible = page && page.classList.contains('active');
    const fingerprint = stocks.map(s => s.code + ':' + s.price + ':' + s.chg + ':' + s.pos60
      + ':' + (s.reason ? s.reason.board : '')).join('|');
    if (!visible && fingerprint === lastPoolFingerprint) return;
    if (fingerprint === lastPoolFingerprint) return;
    lastPoolFingerprint = fingerprint;

    let arr = stocks.filter(s => !searchText || s.code.indexOf(searchText) >= 0 || s.name.indexOf(searchText) >= 0);
    arr = arr.slice().sort((a, b) => {
      if (poolSort === 'code') return a.code.localeCompare(b.code);
      if (poolSort === 'pos60') return (a.pos60 == null ? 999 : a.pos60) - (b.pos60 == null ? 999 : b.pos60);
      return (b.chg || 0) - (a.chg || 0);
    });
    const el = $('poolList');
    if (!arr.length) { el.innerHTML = '<div class="pool-empty">无匹配股票</div>'; return; }
    el.innerHTML = arr.map(s => {
      const lowCls = s.pos60 != null && s.pos60 < 30 ? ' low' : '';
      // 上次涨停原因备注：题材板块 + 一句话原因（开盘啦）
      let reasonHtml = '';
      if (s.reason) {
        const board = s.reason.board || s.reason.theme || '';
        const txt = (board ? '【' + board + '】' : '') + (s.reason.short || '');
        reasonHtml = '<div class="pool-reason" title="' + esc(s.reason.short || board) + '">' + esc(txt) + '</div>';
      }
      return '<div class="pool-item' + (s.hit ? ' hit' : '') + '" data-code="' + s.code + '" data-name="' + esc(s.name) + '">'
        + '<div class="pool-namecol"><div class="pool-name">' + esc(s.name) + '</div>'
        + '<div class="pool-code">' + s.code + '</div>' + reasonHtml + '</div>'
        + '<div class="pool-price ' + signCls(s.chg) + '">' + fmt(s.price)
        + '<small>' + sign(s.chg) + '%</small></div>'
        + '<div class="pool-pos' + lowCls + '">' + (s.pos60 != null ? fmt(s.pos60, 0) + '%' : '--') + '</div>'
        + '</div>';
    }).join('');
  }

  /* ---------- 设置 ---------- */
  function renderRules() {
    const el = $('ruleList');
    el.innerHTML = CONFIG.rules.map(r => {
      const on = Engine.state.rules[r.id] !== false;
      const mode = Engine.ruleMode(r.id);
      const g = r.group === '前置' ? '前置层' : (r.group === '增强' ? '增强层'
        : (r.group === '板块' ? '板块层' : '分时层'));
      return '<div class="rule-row">'
        + '<label class="rule-item"><div class="rule-info"><b>' + r.name
        + ' <span class="tag">' + g + '</span></b><small>' + r.desc + '</small></div>'
        + '<input type="checkbox" data-rule="' + r.id + '"' + (on ? ' checked' : '') + '><span class="switch"></span></label>'
        + '<button type="button" class="rule-mode' + (mode === 'AND' ? ' and' : '')
        + '" data-mode-for="' + r.id + '" title="切换该条件的 AND / OR 关系">' + mode + '</button></div>';
    }).join('');
    el.querySelectorAll('input[data-rule]').forEach(inp => {
      inp.addEventListener('change', () => Engine.toggleRule(inp.dataset.rule));
    });
    el.querySelectorAll('button[data-mode-for]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.modeFor;
        const next = Engine.ruleMode(id) === 'AND' ? 'OR' : 'AND';
        Engine.setRuleMode(id, next);
        btn.textContent = next;
        btn.classList.toggle('and', next === 'AND');
        syncGlobalModeButton();
      });
    });
  }

  function renderThresholds() {
    const defs = [
      ['lowPos', '低位分位阈值 %'], ['marketUp', '大盘涨幅阈值 %'],
      ['biasMax', '乖离上限 %'], ['volMin', '量比下限'], ['volMax', '量比上限'],
      ['riseTx', '分时涨速阈值 %'], ['earlyRiseTx', '早盘即时涨速阈值 %'],
      ['earlyRise1', '早盘1分钟拉升 %'], ['rise1', '1分钟拉升 %'],
      ['rise2', '2分钟拉升 %'], ['rise3', '3分钟拉升 %'], ['rise5', '5分钟拉升 %'],
      ['riseVolBoost', '拉升量能倍数'], ['nearLimit', '即将封板·距涨停 %'],
      ['trailLowFall', '低开档·峰值回落止盈 %'],
      ['trailMidFall', '平开档·峰值回落止盈 %'],
      ['trailHighFall', '高开未博连板·峰值回落止盈 %'],
      ['sealAmount', '封单金额 万元'], ['boardChgMin', '板块涨幅阈值 %'],
      ['boardCoreMin', '核心股数量'], ['boardVolRatio', '核心股量比'],
      ['sealHighOpen', '秒板·高开透支阈值 %'], ['sealFastMin', '秒板·快速封板分钟'],
      ['sealPosHigh', '秒板·高位分位阈值 %'],
      ['sealRiskHigh', '高风险分界线'], ['sealRiskMedium', '中风险分界线'],
      ['sealRiskFilterBuy', '高风险拦截买入提醒 1开/0关'],
      ['sealRiskFutureB', '连板/高乖离加分 1开/0关'],
      ['sealRiskV2', '分时日线炸板模型 1开/0关'],
      ['sealRiskExtreme', '极高风险分界线'],
      ['sealProcessAlert', '盘中开板撤离提醒 1开/0关'],
      ['boardKplMin', '开盘啦题材涨停数阈值'],
      ['boardKplFilterBuy', '题材密集抑制买入 1开/0关'],
      ['boardRemarkDetail', '板块备注首封/核心股 1开/0关'],
      ['boardCoreCapN', '板块备注核心股数量'],
      ['boardLinkedCore', '联动核心个股明细 1开/0关'],
      ['boardLinkedCoreN', '联动核心个股展示数量'],
      ['cooldown', '预警冷却 分钟(快升3/5分)']
    ];
    const el = $('thresholdList');
    if (!el) return;
    el.innerHTML = defs.map(([k, label]) =>
      '<div class="th-item"><label>' + label + '</label><input type="number" step="0.1" data-th="' + k
      + '" value="' + Engine.state.thresholds[k] + '"></div>'
    ).join('');
    el.querySelectorAll('input[data-th]').forEach(inp => {
      inp.addEventListener('change', () => {
        const v = parseFloat(inp.value);
        if (isFinite(v)) Engine.setThreshold(inp.dataset.th, v);
      });
    });
  }

  /** 按逐条 ruleModes 同步全局按钮外观：全部AND=蓝，否则灰（混合时标注） */
  function syncGlobalModeButton() {
    const btn = $('conditionModeBtn');
    if (!btn) return;
    const modes = CONFIG.rules.map(r => Engine.ruleMode(r.id));
    const allAnd = modes.every(m => m === 'AND');
    const anyAnd = modes.some(m => m === 'AND');
    btn.classList.toggle('and', allAnd);
    btn.setAttribute('aria-pressed', allAnd ? 'true' : 'false');
    btn.dataset.mode = allAnd ? 'AND' : 'OR';
    const txt = $('conditionModeText'), badge = $('modeBadge'), note = $('modeNote');
    if (txt) txt.textContent = allAnd ? 'AND（蓝色）· 全部条件参与共振'
      : (anyAnd ? '混合 · 部分AND / 部分OR（点此全设AND）' : 'OR · 每条条件独立预警');
    if (badge) badge.textContent = allAnd ? 'AND · 全部满足' : (anyAnd ? '混合 · 部分AND' : 'OR · 任一满足');
    if (note) note.textContent = allAnd
      ? '当前全部 AND（按钮蓝色）：所有AND条件同时命中才发共振预警；点按钮可一键回到全部OR，也可在下方逐条修改。'
      : (anyAnd
        ? '当前混合：OR条件各自独立预警、AND条件需整组同时命中才共振；点按钮可一键全设AND，也可在下方逐条修改。'
        : '当前全部 OR（按钮灰色）：每条开启条件独立预警；点按钮变蓝即全部设为AND，也可在下方逐条修改。');
  }

  /** 全局关系按钮（批量设置） + 逐条 AND/OR 按钮 + 涨速口径选择器 */
  function renderConditionSettings() {
    const btn = $('conditionModeBtn'), rs = $('riseSource');
    if (btn) {
      syncGlobalModeButton();
      btn.addEventListener('click', () => {
        const allAnd = CONFIG.rules.every(r => Engine.ruleMode(r.id) === 'AND');
        Engine.setAllRuleModes(allAnd ? 'OR' : 'AND');
        const list = $('ruleList');
        if (list) CONFIG.rules.forEach(r => {
          const b = list.querySelector('button[data-mode-for="' + r.id + '"]');
          if (b) { b.textContent = allAnd ? 'OR' : 'AND'; b.classList.toggle('and', !allAnd); }
        });
        syncGlobalModeButton();
      });
    }
    if (rs) {
      rs.value = Engine.state.riseSource || 'min1';
      rs.addEventListener('change', () => Engine.setRiseSource(rs.value));
    }
  }

  function renderPoolSettings(s) {
    const bs = $('blockSelect');
    if (bs && bs.value !== s.poolSource) bs.value = s.poolSource || 'YGC';
    const el = $('customList');
    if (!el) return;
    const arr = s.customPool || [];
    if (!arr.length) { el.innerHTML = '<div class="empty">自选股池为空，输入代码添加</div>'; return; }
    el.innerHTML = arr.map(x =>
      '<div class="custom-item"><span>' + esc(x.name) + ' <small>' + x.code + '</small></span>'
      + '<button class="custom-del" data-code="' + x.code + '">删除</button></div>'
    ).join('');
    el.querySelectorAll('.custom-del').forEach(b => {
      b.addEventListener('click', () => Engine.removeCustomStock(b.dataset.code));
    });
  }
  function renderPrefs(s) {
    const ps = $('pollSelect');
    if (ps) ps.value = String(s.pollInterval || CONFIG.poll.quoteMs);
    const ms = $('minuteSelect');
    if (ms) ms.value = String(s.minuteInterval || CONFIG.poll.minuteMs);
    const ds = $('sourceSelect');
    if (ds && API.getDataSource) ds.value = API.getDataSource();
    // v33：桥接配置回填
    const bu = $('bridgeUrl');
    if (bu && document.activeElement !== bu) bu.value = s.bridgeUrl || '';
    const bb = $('bridgeBlock');
    if (bb && document.activeElement !== bb) bb.value = s.bridgePoolBlock || 'YGC';
    const bst = $('bridgeStatus');
    if (bst) {
      if (s.syncedPool) {
        const t = s.bridgeLastSync ? new Date(s.bridgeLastSync).toLocaleTimeString('zh-CN', { hour12: false }) : '';
        bst.innerHTML = '✓ 已同步 <b>' + esc(s.syncedPool.name || s.syncedPool.block) + ' ' + s.syncedPool.count + '只</b>' + (t ? ' · ' + t : '')
          + ' · 覆盖内置=' + (s.bridgePoolSync ? '开' : '关');
      } else if (s.bridgeUrl) {
        bst.textContent = '桥接已配置（' + s.bridgeUrl + '），尚未同步股池。点「⇅ 从通达信同步股池」。';
      } else {
        bst.textContent = '未配置桥接。股池使用APP内置快照。';
      }
    }
  }

  function renderNotifyOptions() {
    const o = Notify.getOptions();
    $('optNotify').checked = o.notify;
    $('optSound').checked = o.sound;
    $('optVibrate').checked = o.vibrate;
  }

  /* ---------- 日志 ---------- */
  function logItemHTML(l) {
    let typeCls = 'event', typeName = '运行';
    if (l.type === 'alert') {
      const lv = l.extra && l.extra.level;
      typeCls = lv || 'alert';
      typeName = lv === 'critical' ? '涨停' : (lv === 'warning' ? '拉升' : (lv === 'system' ? '信号' : '预警'));
    }
    let extraHTML = '';
    if (l.extra) {
      const e = l.extra;
      const bits = [];
      if (e.price != null) bits.push('价 ' + fmt(e.price));
      if (e.chg != null) bits.push('<span class="' + signCls(e.chg) + '">' + sign(e.chg) + '%</span>');
      if (e.pos60 != null) bits.push('分位 ' + fmt(e.pos60, 0) + '%');
      if (e.bias != null) bits.push('乖离 ' + fmt(e.bias, 1) + '%');
      if (e.rise) bits.push('3分 ' + sign(e.rise.r3, 1) + '% / 5分 ' + sign(e.rise.r5, 1) + '% / 量能 ' + fmt(e.rise.volBoost, 1) + 'x');
      if (e.reason) bits.push(esc(e.reason));
      if (bits.length) extraHTML = '<div class="log-extra">' + bits.join('　') + '</div>';
    }
    return '<div class="log-item">'
      + '<div class="log-item-head"><span class="log-type ' + typeCls + '">' + typeName + '</span><span class="log-time">' + esc(l.time) + '</span></div>'
      + '<div class="log-msg">' + esc(l.message) + '</div>' + extraHTML + '</div>';
  }

  function renderLogs() {
    const st = LOG.stats();
    $('logTotal').textContent = st.total;
    $('logToday').textContent = st.today;
    $('logAlerts').textContent = st.alerts;
    let list;
    if (currentLogFilter === 'all') list = LOG.get('all');
    else if (currentLogFilter === 'event') list = LOG.get('system');
    else list = LOG.get(currentLogFilter); // critical/warning/system(预警级别)
    const el = $('logList');
    el.innerHTML = list.length ? list.slice(0, 200).map(logItemHTML).join('') : '<div class="log-empty">暂无匹配的日志记录</div>';
  }

  /* ---------- 首板记录 ---------- */
  function renderRecord() {
    const st = Record.stats();
    $('recDays').textContent = st.days;
    $('recCount').textContent = st.n;
    $('recWin').textContent = st.winRate + '%';
    $('recAvg').textContent = (Number(st.avg) > 0 ? '+' : '') + st.avg + '%';
    const days = Record.all();
    const el = $('recList');
    if (!days.length) { el.innerHTML = '<div class="rec-empty">暂无记录，点「记录今日首板」开始</div>'; return; }
    el.innerHTML = days.map(day => {
      const head = '<div class="rec-day-head"><span>' + esc(day.date.slice(0,4)+'-'+day.date.slice(4,6)+'-'+day.date.slice(6))
        + '</span><small>' + day.items.length + '只首板</small></div>';
      const items = day.items.map(it => {
        const retHTML = it.ret != null
          ? '<div class="rec-ret ' + signCls(it.ret) + '">' + sign(it.ret) + '%<small>' +
            esc(it.exitMode || (it.status === '策略卖出' ? '策略卖出' : '竞价卖')) + '</small></div>'
          : '<div class="rec-ret" style="color:var(--dim)">待结算<small>' + esc(it.status) + '</small></div>';
        return '<div class="rec-item" data-code="' + esc(it.code) + '">'
          + '<div class="rec-rank">' + it.rank + '</div>'
          + '<div class="rec-info"><b>' + esc(it.name) + ' <small style="color:var(--dim);font-weight:400">' + it.code + '</small></b>'
          + '<small>首封 ' + esc(it.firstTime) + ' · 封单 ' + (it.fund ? (it.fund/1e4).toFixed(0)+'万' : '--') + ' · ' + esc(it.theme) + '</small></div>'
          + retHTML + '</div>';
      }).join('');
      return '<div class="rec-day">' + head + items + '</div>';
    }).join('');
  }

  /* ---------- 竞价选股 ---------- */
  function renderAuction() {
    const d = typeof Auction !== 'undefined' ? Auction.all() : null;
    $('aucCount').textContent = d && d.count != null ? d.count : '0';
    $('aucFirst').textContent = d && d.firstCount != null ? d.firstCount : '0';
    $('aucTime').textContent = d && d.ts
      ? new Date(d.ts).toLocaleTimeString('zh-CN', { hour12: false }) : '--';
    const el = $('aucList');
    if (!el) return;
    if (!d || !d.list || !d.list.length) {
      el.innerHTML = '<div class="empty">竞价后点「立即扫描」，或等待自动扫描（每5分钟）</div>';
      return;
    }
    el.innerHTML = d.list.map(h => {
      const tag = h.prevTag === '首板' ? '<span class="auc-tag first">昨首板</span>'
        : (h.prevTag === '连板' ? '<span class="auc-tag again">昨连板</span>'
        : '<span class="auc-tag none">' + esc(h.prevTag || '未知') + '</span>');
      const cur = (h.curChg != null && h.curChg !== h.chg)
        ? ' · 现价' + sign(h.curChg) + '%' : '';
      return '<div class="auc-item" data-code="' + esc(h.code) + '">'
        + '<div class="auc-info"><b>' + esc(h.name) + ' <small style="color:var(--dim);font-weight:400">' + h.code + '</small></b>'
        + '<small>开盘 ' + fmt(h.open) + ' · 昨收 ' + fmt(h.prevClose) + ' · 量比 ' + fmt(h.volRatio, 1) + ' · ' + tag + cur + '</small></div>'
        + '<div class="auc-chg ' + signCls(h.chg) + '">' + sign(h.chg) + '%<small>开盘涨幅</small></div>'
        + '</div>';
    }).join('');
  }

  /* ---------- 首板卖出策略监控 ---------- */
  const SIG_LABEL = {
    low_auction: '竞价卖', trail_stop: '回落止盈', high_auction: '高开竞价卖',
    trail_low: '低开回落止盈', trail_high: '高开回落止盈',
    lian_start: '三条件·博连板', sealed_hold: '封板持有', broken_board: '炸板警示', tail_auction: '尾盘竞价出'
  };
  function renderSellMonitor() {
    if (typeof SellMonitor === 'undefined') return;
    const v = SellMonitor.view();
    const th = (typeof Engine !== 'undefined' && Engine.state && Engine.state.thresholds) || {};
    const stat = $('sellTrailStat');
    if (stat) stat.textContent = (th.trailLowFall != null ? th.trailLowFall : 1) + '/'
      + (th.trailHighFall != null ? th.trailHighFall : 1) + '/'
      + (th.trailMidFall != null ? th.trailMidFall : 0.5) + '%';
    const toggle = $('sellToggle');
    if (toggle) {
      toggle.textContent = v.enabled ? '监控中' : '已关闭';
      toggle.classList.toggle('on', !!v.enabled);
    }
    const cnt = $('sellWatchCount');
    if (cnt) cnt.textContent = v.rows.length;
    const sigN = $('sellSignalCount');
    if (sigN) sigN.textContent = v.rows.filter(r => r.signals.length).length;
    const el = $('sellWatchList');
    if (!el) return;
    if (!v.rows.length) {
      el.innerHTML = '<div class="rec-empty">暂无待卖股。在上方记录首板后，次日（T+1）将自动进入卖出策略监控</div>';
      return;
    }
    el.innerHTML = v.rows.map(r => {
      const bc = r.bucket === 'low' ? 'low' : (r.bucket === 'mid' ? 'mid' : 'high');
      const bcls = r.bucket === 'low' ? 'down' : (r.bucket === 'high' ? 'up' : '');
      let stratDesc = '';
      if (r.bucket === 'low') stratDesc = '低开' + sign(r.openChg) + '% · 移动止盈 · 峰值' + fmt(r.peak) + ' · 回落' + r.fall + '%/' + r.trailThr + '%';
      else if (r.bucket === 'mid') stratDesc = '移动止盈 · 峰值' + fmt(r.peak) + ' · 回落' + r.fall + '%/' + r.trailThr + '%';
      else if (r.gateOk) stratDesc = '三条件齐·小仓博连板 · ' + (r.sealed ? '已封板' + (r.sealTime ? '(' + r.sealTime + ')' : '') : '未封板');
      else stratDesc = '高开' + sign(r.openChg) + '% · 移动止盈 · 峰值' + fmt(r.peak) + ' · 回落' + r.fall + '%/' + r.trailThr + '%' + (r.gateMissing ? '（未博连板，缺：' + r.gateMissing + '）' : '');
      const sigHTML = r.signals.length
        ? r.signals.map(s => '<span class="sell-sig">' + esc(SIG_LABEL[s.sig] || s.sig) +
            ' <small>' + esc(new Date(s.ts).toLocaleTimeString('zh-CN', { hour12: false })) + '</small></span>').join('')
        : '<span class="sell-sig none">待触发</span>';
      return '<div class="sell-item" data-code="' + esc(r.code) + '">'
        + '<div class="sell-top"><b>' + esc(r.name) + ' <small>' + esc(r.code) + '</small></b>'
        + '<span class="sell-bucket ' + bc + '">' + esc(r.bucketName) + '</span></div>'
        + '<div class="sell-meta">' + esc(stratDesc) + '</div>'
        + '<div class="sell-signals">' + sigHTML + '</div></div>';
    }).join('');
  }

  /* ---------- 首页：个股推荐卖出模式 ---------- */
  const HOME_MODE_LABEL = {
    auto: '策略推荐', auction: '全部竞价卖', trail: '移动止盈(分档阈值)', lian: '条件博连板'
  };
  function setHomeSellMode(mode) {
    if (!HOME_MODE_LABEL[mode]) return;
    homeSellMode = mode;
    try { localStorage.setItem(HOME_SELL_KEY, mode); } catch (e) {}
    renderHomeSell();
  }
  function homeSellAdvice(r) {
    const oc = Number(r.openChg || 0);
    if (homeSellMode === 'auction') {
      return { label: '竞价卖', cls: 'low', desc: '保守模式：不看开盘幅度，竞价卖出落袋' };
    }
    if (homeSellMode === 'trail') {
      return { label: '移动止盈', cls: 'mid', desc: '平衡模式：按各档阈值移动止盈（低开/高开未博连板默认回落1%，平开默认0.5%），阈值可在设置页修改' };
    }
    if (homeSellMode === 'lian') {
      return { label: '条件博连板', cls: 'high', desc: '激进模式：仅大盘站20日线+板块联动≥2+早盘首封齐才博，炸板即走' };
    }
    // auto：沿用修正后的策略（低开/高开未博连板均改为移动止盈）
    if (r.bucket === 'low') return { label: '低开移动止盈', cls: 'low', desc: '低开' + sign(oc) + '%：峰值回落' + (r.trailThr != null ? r.trailThr : 1) + '%卖出（当前峰值' + fmt(r.peak) + '，回落' + fmt(r.fall) + '%）' };
    if (r.bucket === 'mid') return { label: '移动止盈', cls: 'mid', desc: '平开0~6%：峰值回落' + (r.trailThr != null ? r.trailThr : 0.5) + '%卖出（当前峰值' + fmt(r.peak) + '，回落' + fmt(r.fall) + '%）' };
    if (r.gateOk) return { label: '条件博连板', cls: 'high', desc: '高开' + sign(oc) + '% 且三条件齐：小仓博连板，封板持有/炸板即走' };
    return { label: '高开移动止盈', cls: 'high', desc: '高开' + sign(oc) + '% 不满足连板条件：峰值回落' + (r.trailThr != null ? r.trailThr : 1) + '%卖出' + (r.gateMissing ? '（缺：' + r.gateMissing + '）' : '') };
  }
  function renderHomeSell() {
    const sel = $('homeSellMode');
    if (sel) sel.value = homeSellMode;
    const badge = $('homeSellBadge');
    if (badge) badge.textContent = HOME_MODE_LABEL[homeSellMode] || '策略推荐';
    const el = $('homeSellList');
    if (!el) return;
    if (typeof SellMonitor === 'undefined') { el.innerHTML = '<div class="rec-empty">卖出监控模块未加载</div>'; return; }
    const rows = SellMonitor.view().rows;
    if (!rows.length) {
      el.innerHTML = '<div class="rec-empty">暂无待卖股，记录首板后 T+1 自动显示</div>';
      return;
    }
    el.innerHTML = rows.map(r => {
      const a = homeSellAdvice(r);
      return '<div class="sell-item home-sell-item" data-code="' + esc(r.code) + '">'
        + '<div class="sell-top"><b>' + esc(r.name) + ' <small>' + esc(r.code) + '</small></b>'
        + '<span class="sell-bucket ' + a.cls + '">' + esc(a.label) + '</span></div>'
        + '<div class="sell-meta">开盘 ' + sign(r.openChg) + '% · 现价 ' + fmt(r.price) + ' · ' + esc(a.desc) + '</div>'
        + '</div>';
    }).join('');
  }

  /* ---------- 每日复盘 ---------- */
  function renderReview() {
    if (typeof Review === 'undefined') return;
    const r = Review.latest();
    const empty = $('rvEmpty'), body = $('rvBody');
    if (!empty || !body) return;
    if (!r) { empty.style.display = 'block'; body.style.display = 'none'; return; }
    empty.style.display = 'none'; body.style.display = 'block';

    $('rvDate').textContent = r.date + ' · ' + r.framework;
    const upEl = $('rvUpdated');
    if (upEl) {
      if (r.ts) {
        upEl.style.display = 'block';
        upEl.textContent = '↻ 数据更新于 ' + new Date(r.ts).toLocaleString('zh-CN', { hour12: false });
      } else { upEl.style.display = 'none'; }
    }
    const lvl = $('rvLevel');
    lvl.textContent = r.level;
    lvl.className = 'rv-level ' + (r.levelCls || 'neutral');
    $('rvTotal').textContent = r.scores.total;
    $('rvFramework').textContent = r.framework;
    $('rvPosition').textContent = r.position;
    $('rvAction').textContent = r.action || '';

    // 四维评分条
    const sc = r.scores;
    const bars = [
      { k: '情绪温度 A', v: sc.A, max: 30 },
      { k: '指数环境 B', v: sc.B, max: 25 },
      { k: '板块联动 C', v: sc.C, max: 25 },
      { k: '核心强度 D', v: sc.D, max: 20 }
    ];
    $('rvBars').innerHTML = bars.map(b =>
      '<div class="rv-bar-row"><span class="k">' + b.k + '</span>'
      + '<span class="track"><i style="width:' + clampPct(b.v / b.max * 100) + '%"></i></span>'
      + '<span class="v">' + b.v + '/' + b.max + '</span></div>'
    ).join('');

    // 天时：指数环境
    const d = r.detail || {};
    const idx = r.index || {};
    $('rvIdxBadge').textContent = idx.above ? '站上20日线' : '跌破20日线';
    $('rvIdxBadge').className = 'badge ' + (idx.above ? 'ok' : 'no');
    const majHTML = (r.majors || []).map(m =>
      '<div class="rv-stat"><b class="' + signCls(m.chg) + '">' + sign(m.chg) + '%</b><span>' + esc(m.name) + '</span></div>'
    ).join('');
    $('rvIndexStats').innerHTML = majHTML
      + '<div class="rv-stat"><b>' + d.totalZT + '</b><span>涨停家数</span></div>'
      + '<div class="rv-stat"><b class="down">' + (d.limitDown == null ? '—' : d.limitDown) + '</b><span>跌停家数</span></div>';
    const promo = d.promoRate == null ? '无历史对比' : d.promoRate + '%';
    $('rvIndexText').innerHTML = '上证 <b class="' + signCls(idx.chg) + '">' + sign(idx.chg) + '%</b>'
      + ' · MA20 ' + fmt(idx.ma20) + ' · 20日线' + (idx.above ? '上方' : '下方')
      + '。<br>最高连板 <b class="gold">' + d.maxBoards + '</b> 板（2板' + d.ladderBuckets.b2
      + ' / 3板' + d.ladderBuckets.b3 + ' / 4板+' + d.ladderBuckets.b4
      + '）· 晋级率 ' + promo + ' · 早盘封板 ' + d.earlySeal + ' 只。';

    // 地利：联动板块
    const bl = r.linkBoards || [];
    $('rvBoards').innerHTML = bl.length ? bl.map(b => {
      const pill = b.withIndex === '同向' ? '<span class="rv-pill same">同向共振</span>'
        : (b.withIndex === '逆势' ? '<span class="rv-pill anti">逆势抱团</span>' : '<span class="rv-pill">背离</span>');
      return '<div class="rv-board-item">'
        + '<div class="rv-board-top"><b>' + esc(b.name) + '</b>'
        + '<span class="rv-board-chg ' + signCls(b.chg) + '">' + sign(b.chg) + '%</span></div>'
        + '<div class="rv-board-meta">' + pill
        + '<span class="rv-pill">涨停 ' + b.ztCount + '</span>'
        + '<span class="rv-pill">主力净额 ' + (b.mainNet >= 0 ? '+' : '') + fmt(b.mainNet / 1e8, 1) + '亿</span>'
        + '<span class="rv-pill">联动率 ' + b.linkRate + '%</span></div></div>';
    }).join('') : '<div class="rv-text">今日无满足「上涨＋主力净流入」的联动板块，市场缺乏合力。</div>';

    // 人和：核心个股
    const core = r.coreStocks || [];
    $('rvCore').innerHTML = core.length ? core.map((s, i) =>
      '<div class="rv-core-item" data-code="' + esc(s.code) + '">'
      + '<span class="rv-rank">' + (i + 1) + '</span>'
      + '<span class="rv-core-info"><b>' + esc(s.name) + ' <small>' + esc(s.code) + '</small></b>'
      + '<small>' + (num2(s.boards) >= 2 ? s.boards + '连板' : '首板')
      + ' · 首封 ' + esc(s.firstTime) + ' · 封单 ' + fmt(s.fund / 1e8, 2) + '亿'
      + (s.inTopTheme ? ' · 最强题材' : '') + '</small></span>'
      + '<span class="rv-core-score">' + s.score + '</span></div>'
    ).join('') : '<div class="rv-text">今日涨停池无数据（非交易时段或接口不可用）。</div>';

    // 月股池推荐
    const rec = r.recommend || [];
    $('rvRecommend').innerHTML = rec.length ? rec.map(s =>
      '<div class="rv-rec-item" data-code="' + esc(s.code) + '">'
      + '<span class="rv-core-info"><b>' + esc(s.name) + ' <small>' + esc(s.code) + '</small></b>'
      + '<small>' + esc(s.reason) + ' · 首封 ' + esc(s.firstTime) + '</small></span>'
      + '<span class="rv-board-tag">' + (num2(s.boards) >= 2 ? s.boards + '板' : '首板') + '</span></div>'
    ).join('') : '<div class="rv-text">月股池内今日无命中涨停天梯的标的。</div>';

    // 交易策略清单
    const strat = [
      { t: '① 框架判定', d: r.framework + '。' + (r.action || '') + ' 建议仓位 ' + r.position + '。' },
      { t: '② 天时买点', d: '缩量下杀后出现放量撬跌停/吃大封单、指数日内拐点再右侧确认；早盘左侧不赌，等右侧。' },
      { t: '③ 地利选板', d: '只在「涨幅榜＋涨停集群＋主力净流入」三者共振的板块选票；板块内涨停越多、梯队越全越优先。' },
      { t: '④ 人和选票', d: '板块内选身位最前、封单最强、题材最纯的核心票；无辨识度的后排不碰。' },
      { t: '⑤ 卖出纪律', d: '竞价不及预期（利空一字跌停、竞价向下杀）立即走；高位情绪股不隔第二夜。T+1 卖出：低开<0当日峰值回落1%止盈、平开0~6%峰值回落0.5%止盈、高开≥6%三条件齐才博连板否则峰值回落1%止盈（阈值可在设置页修改）。' }
    ];
    $('rvStrategy').innerHTML = strat.map(s =>
      '<div class="rv-strat-item"><b>' + s.t + '</b>' + esc(s.d) + '</div>'
    ).join('');

    // ===== 下一交易日策略 =====
    const nd = r.nextDayStrategy;
    if (nd) {
      const cyc = $('rvCycle');
      cyc.textContent = nd.cycle + ' · ' + nd.tone;
      cyc.className = 'rv-cycle' + (nd.tone === '防守' ? ' cool' : (nd.tone === '积极' ? ' calm' : ''));
      $('rvNextFocus').innerHTML = '<b>主线方向：</b>' + esc(nd.focus) + ' <b>建议仓位 ' + esc(nd.maxPos) + '</b>';
      const clsMap = { '符合预期': 'b-ok', '不及预期': 'b-bad', '超预期': 'b-good' };
      $('rvNextRules').innerHTML = (nd.rules || []).map(ru =>
        '<div class="rv-rule-item ' + (clsMap[ru.k] || '') + '"><b>' + esc(ru.k) + '</b><span>' + esc(ru.v) + '</span></div>'
      ).join('');
    }

    // ===== 核心前10个股 =====
    const top10 = r.coreStocks || [];
    $('rvTop10').innerHTML = top10.length ? top10.map(s =>
      '<div class="rv-top10-item" data-code="' + esc(s.code) + '">'
      + '<div class="rv-top10-head">'
      + '<span class="rv-rank">' + s.rank + '</span>'
      + '<span class="nm">' + esc(s.name) + ' <small>' + esc(s.code) + '</small></span>'
      + '<span class="rv-brd ' + (num2(s.boards) >= 2 ? '' : 'first') + '">'
      + (num2(s.boards) >= 2 ? s.boards + '连板' : '首板') + '</span></div>'
      + '<div class="rv-top10-logic">' + esc(s.logic) + '</div>'
      + '<div class="rv-expect">次日预期 · ' + esc(s.expect ? s.expect.text : '') + '</div>'
      + '</div>'
    ).join('') : '<div class="rv-text">暂无核心个股数据。</div>';

    // ===== 竞价观察（静态预期锚点；竞价判定由 renderAuctionJudge 覆盖）=====
    renderAuctionWatch(r.auctionWatch || []);

    // ===== 观察标的 =====
    const wl = r.watchlist || [];
    $('rvWatchlist').innerHTML = wl.length ? wl.map(w =>
      '<div class="rv-watch-item" data-code="' + esc(w.code) + '">'
      + '<div class="rv-watch-head"><b>' + esc(w.name) + '</b>'
      + '<span class="rv-brd ' + (num2(w.boards) >= 2 ? '' : 'first') + '">'
      + (num2(w.boards) >= 2 ? w.boards + '连板' : '首板') + '</span>'
      + '<span class="lk">联动:' + esc(w.linkBoard || w.theme) + '</span></div>'
      + '<div class="rv-watch-reason">涨停原因：' + esc(w.reason) + '</div>'
      + '<div class="rv-watch-logic">炒作逻辑：' + esc(w.logic) + '</div>'
      + '<div class="rv-watch-focus">观察：' + esc(w.focus) + '</div>'
      + '</div>'
    ).join('') : '<div class="rv-text">暂无观察标的。</div>';
  }

  /** 竞价观察列表静态渲染（含每只超预期阈值） */
  function renderAuctionWatch(watch) {
    const el = $('rvAuctionWatch');
    if (!el) return;
    el.innerHTML = watch.length ? watch.map(w =>
      '<div class="rv-auc-item" data-code="' + esc(w.code) + '">'
      + '<span class="rv-auc-name">' + esc(w.name)
      + '<small>' + esc(w.theme || '') + ' · ' + (num2(w.boards) >= 2 ? w.boards + '连板' : '首板') + '</small></span>'
      + '<span class="rv-auc-metric"><b>高开≥' + num2(w.expectOpen) + '%</b>量能≥' + num2(w.expectVol) + '倍</span>'
      + '<span class="rv-verdict static">待判定</span>'
      + '</div>'
    ).join('') : '<div class="rv-text">暂无竞价观察标的。</div>';
  }

  /** 竞价动态判定结果渲染 */
  function renderAuctionJudge(j) {
    const lvl = $('rvAuctionLevel'), sec = $('rvAuctionSectors'), el = $('rvAuctionWatch');
    if (!el) return;
    if (lvl) {
      lvl.style.display = 'block';
      lvl.textContent = j.level + ' · ' + j.superCount + '只超预期 · 判定于 ' + j.judgedAt;
    }
    if (sec) {
      sec.style.display = 'flex';
      sec.innerHTML = (j.sectors || []).length
        ? j.sectors.map(s => '<span class="rv-sec-pill">' + esc(s.theme) + ' 超' + s.super + '/符' + s.ok + '</span>').join('')
        : '<span class="rv-text">竞价暂无超预期板块聚集。</span>';
    }
    const vcls = { '超预期': 'super', '符合预期': 'ok', '不及预期': 'bad', '虚高谨慎': 'warn', '无数据': 'static' };
    el.innerHTML = (j.picks || []).map(x =>
      '<div class="rv-auc-item" data-code="' + esc(x.code) + '">'
      + '<span class="rv-auc-name">' + esc(x.name)
      + '<small>' + esc(x.theme || '') + ' · ' + (num2(x.boards) >= 2 ? x.boards + '连板' : '首板') + '</small></span>'
      + '<span class="rv-auc-metric"><b class="' + signCls(x.openPct) + '">' + sign(x.openPct, 1) + '%</b>量' + num2(x.volRatio) + '倍</span>'
      + '<span class="rv-verdict ' + (vcls[x.verdict] || 'static') + '">' + esc(x.verdict) + '</span>'
      + '</div>'
    ).join('');
  }

  function clampPct(v) { return Math.round(Math.max(0, Math.min(100, v))); }
  function num2(v) { const n = parseFloat(v); return isFinite(n) ? n : 0; }

  /* ---------- 通用 ---------- */
  function renderSnapshot(s) {
    renderIndex(s.index);
    renderMajorIndices(s.majorIndices);
    renderAlerts(s.alerts);
    renderPool(s.stocks);
    renderBoards(s);
    // 风控页渲染（内部取 Engine.riskBoard，含全池风险分）
    {
      const rp = document.getElementById('page-risk');
      if (rp && rp.classList.contains('active')) renderRisk();
      const lp = document.getElementById('page-lian2');
      if (lp && lp.classList.contains('active')) renderLian2();
    }
    renderPoolSettings(s);
    renderPrefs(s);
    renderHomeSell();
    $('statScan').textContent = s.stats.scanned;
    $('statCand').textContent = s.stats.candidates;
    $('statAlert').textContent = s.stats.alertsToday;
    // 行情刷新状态
    const dot = $('qsDot'), txt = $('qsText');
    if (dot && txt) {
      const st = s.stats || {};
      const sec = Math.round((s.pollInterval || CONFIG.poll.quoteMs) / 1000);
      if (st.lastQuoteTs) {
        const t = new Date(st.lastQuoteTs).toLocaleTimeString('zh-CN', { hour12: false });
        dot.className = 'qs-dot ok';
        txt.textContent = '行情已更新 ' + t + ' · 每' + sec + '秒刷新' + (st.quoteFails ? ' · 最近重试' + st.quoteFails + '次' : '');
      } else if (st.quoteFails > 0) {
        dot.className = 'qs-dot err';
        txt.textContent = '行情连接失败，正在自动重试…（可点右侧刷新）';
      } else {
        dot.className = 'qs-dot';
        txt.textContent = '行情连接中…';
      }
    }
  }

  /* ---------- v33：风控页（炸板风险打分全池排行） ---------- */
  function renderRisk() {
    const el = $('riskList');
    const sumEl = $('riskSummary');
    if (!el || typeof Engine === 'undefined') return;
    const rows = Engine.riskBoard();
    if (!rows.length) {
      el.innerHTML = '<div class="empty">尚无行情数据，启动监控后自动计算全池风险分</div>';
      if (sumEl) sumEl.innerHTML = '';
      return;
    }
    // 分层统计（对全部有行情的股做预打分，标注触板股数）
    const cnt = { extreme: 0, high: 0, medium: 0, low: 0 };
    let sealedN = 0;
    rows.forEach(r => { cnt[r.level] = (cnt[r.level] || 0) + 1; if (r.sealed) sealedN++; });
    if (sumEl) {
      sumEl.innerHTML = [
        ['极高', cnt.extreme, 'extreme'], ['高', cnt.high, 'high'],
        ['中', cnt.medium, 'medium'], ['低', cnt.low, 'low'],
        ['已触板', sealedN, 'seal']
      ].map(([label, n, cls]) => '<div class="risk-stat ' + cls + '"><b>' + n + '</b><span>' + label + '</span></div>').join('');
    }
    // 列表：已触板优先，其次按分数降序；最多展示40只
    const show = rows.slice(0, 40);
    el.innerHTML = show.map(r => {
      const detHtml = (r.detail || []).slice(0, 5).map(d =>
        '<span class="risk-chip ' + (d.pts > 0 ? 'plus' : 'minus') + '">' + esc(d.name) + ' ' + (d.pts > 0 ? '+' : '') + d.pts + '</span>').join('');
      const procHtml = r.process
        ? '<div class="risk-process">⚠ ' + esc(r.process.signal) + '</div>' : '';
      const sealTag = r.sealed ? '<span class="risk-sealed">● 已触板</span>' : '';
      const knownTag = r.boardZtKnown ? '' : '<span class="risk-unknown">板块未知</span>';
      // v38：触板分定格标注 / 未触板预估标注，让"分数为何变动"可解释
      const lockTag = r.locked
        ? '<span class="risk-lock">🔒 触板定格' + (r.lockedAt ? ' ' + esc(r.lockedAt) : '') + '</span>'
        : '<span class="risk-provisional">预估·盘中动态</span>';
      return '<div class="risk-item ' + r.level + '" data-code="' + r.code + '" data-name="' + esc(r.name) + '">'
        + '<div class="risk-row1">'
        + '<div class="risk-name"><b>' + esc(r.name) + '</b><small>' + r.code + '</small></div>'
        + '<div class="risk-price ' + signCls(r.chg) + '">' + fmt(r.price) + '<small>' + sign(r.chg) + '%</small></div>'
        + '<div class="risk-score ' + r.level + '">' + r.score + '<small>分</small></div>'
        + '</div>'
        + '<div class="risk-bar"><i class="' + r.level + '" style="width:' + r.score + '%"></i></div>'
        + '<div class="risk-row2"><span class="risk-label ' + r.level + '">' + esc(r.label) + '</span>'
        + '<span class="risk-rate">历史炸板率 ' + r.breakRate + '%</span>' + sealTag + knownTag + lockTag + '</div>'
        + '<div class="risk-chips">' + detHtml + '</div>'
        + '<div class="risk-advice">' + esc(r.advice) + '</div>'
        + procHtml
        + '</div>';
    }).join('');
  }

  /* v34：连板研究页 */
  let lian2State = { day: '', filter: '', sort: 'score', quick: '', inited: false, live: {}, liveTs: 0 };
  function lian2Data() { return (typeof window !== 'undefined' && window.LIAN2_DATA) || null; }

  /** v37：联网回填待验证预测的竞价数据（竞价结束后点击刷新即可看到真实竞价）
   *  用最新行情的开盘价算 ret_open，按后端同款分档给出 auction/buy_point。 */
  async function refreshLian2Auction() {
    const d = lian2Data();
    if (!d) return { ok: false, msg: '研究数据未加载' };
    const pend = d.rows.filter(r => r.pending);
    if (!pend.length) return { ok: true, n: 0, msg: '无待验证预测' };
    const secids = pend.map(r => (String(r.code).startsWith('6') ? '1.' : '0.') + r.code);
    let quotes = {};
    try {
      quotes = await (typeof API !== 'undefined' && API.fetchQuotes ? API.fetchQuotes(secids) : {});
    } catch (e) {}
    if (!Object.keys(quotes).length) return { ok: false, msg: '行情接口暂不可用，稍后重试' };
    let n = 0;
    pend.forEach(r => {
      const q = quotes[r.code];
      if (!q || !(q.open > 0)) return;
      const buy = r.buy || r.close;
      if (!(buy > 0)) return;
      const o = (q.open - buy) / buy * 100;
      // 竞价分档（与后端一致）
      let auction = o >= 7 ? '一字/接近涨停' : o >= 5 ? '大超预期' : o >= 3 ? '超预期' : o >= 0 ? '符合预期' : '不及预期';
      let bp, reason;
      const sc = r.score || 0, co = r.board_co_zt || 0;
      if (o >= 9.5) { bp = '无法买入(一字板)'; reason = '竞价一字封死，只能等开板或次日'; }
      else if (o >= 7) { bp = '打板/排板'; reason = '接近涨停开，强接力；打回封板，不接秒板'; }
      else if (o >= 5) { if (sc >= 58 && co >= 1) { bp = '打板'; reason = '高分开盘+预测分高+板块共振，打回封确认'; } else { bp = '半路'; reason = '大高开但预测分一般，观察回踩承接'; } }
      else if (o >= 3) { if (sc >= 58) { bp = '半路'; reason = '超预期+预测分高，等回踩不破开盘价介入'; } else { bp = '低吸'; reason = '超预期但预测分一般，低吸为主'; } }
      else if (o >= 0) { bp = sc >= 58 ? '低吸' : '观望'; reason = '符合预期，' + (sc >= 58 ? '预测分高可分歧低吸' : '该档二板炸板率高，观望'); }
      else { bp = o >= -3 ? (sc < 65 ? '放弃' : '低吸') : '放弃'; reason = '低开，' + (sc < 65 ? '低开组二板炸板率高，放弃' : '仅恐慌低吸博反包，严格止损'); }
      lian2State.live[r.code] = { ret_open: +o.toFixed(2), auction, buy_point: bp, buy_reason: reason, price: q.price, ts: Date.now() };
      n++;
    });
    lian2State.liveTs = Date.now();
    renderLian2();
    return { ok: true, n, msg: '已回填 ' + n + ' 只竞价数据' };
  }
  /** v37：今日盘后复盘预警区（用已收盘5分钟分时回算的盘中预警时间线） */
  function renderReviewAlerts() {
    const box = $('reviewAlertsBox');
    if (!box) return;
    const d = (typeof window !== 'undefined' && window.REVIEW_ALERTS) || null;
    const sum = $('reviewAlertsSummary');
    if (!d || !d.stocks || !d.stocks.length) {
      if (sum) sum.textContent = '今日盘后复盘预警 · 暂无数据';
      return;
    }
    const cnt = d.stocks.reduce((a, s) => a + s.alerts.length, 0);
    if (sum) sum.textContent = '今日盘后复盘预警（' + d.date.slice(4, 6) + '/' + d.date.slice(6) + ' · ' + d.stocks.length + '只首板 · ' + cnt + '条信号）点击展开';
    const note = $('reviewAlertsNote');
    if (note) note.textContent = d.note || '';
    const list = $('reviewAlertsList');
    if (!list) return;
    const lvName = { critical: '封板', warning: '提醒' };
    list.innerHTML = d.stocks.map(s => {
      const tags = s.alerts.map(a =>
        '<span class="ra-tag ' + a.level + '" title="' + esc(a.detail || '') + '">' + esc(a.time) + ' ' + esc(a.label) + '</span>').join('');
      return '<div class="ra-card">'
        + '<div class="ra-head"><b>' + esc(s.name) + '</b> <span class="ra-code">' + esc(s.code) + '</span>'
        + '<span class="ra-meta">急拉+' + s.rise5_max + '%(' + esc(s.rise5_time) + ') · 触板' + esc(s.first_touch || '-') + ' · 收' + s.close + '</span></div>'
        + '<div class="ra-tags">' + (tags || '<span class="ra-tag">无触发信号</span>') + '</div>'
        + '</div>';
    }).join('');
  }

  function renderLian2Quick() {
    const box = document.getElementById('lian2Quick');
    if (!box) return;
    box.querySelectorAll('.qbtn').forEach(b => b.classList.toggle('active', (b.dataset.quick || '') === lian2State.quick));
  }
  function initLian2Filters() {
    const d = lian2Data();
    if (!d) return;
    const sub = $('lian2Sub');
    if (sub && d.meta) {
      const m = d.meta;
      sub.textContent = '近三月' + m.total + '例首板 · 连板率' + m.base_rate + '% · 最新' +
        m.last_date.slice(4, 6) + '/' + m.last_date.slice(6) + '有' + m.pending_total + '笔待验证预测';
    }
    const daySel = $('lian2Day');
    if (daySel && !lian2State.inited) {
      daySel.innerHTML = '<option value="">全部交易日</option>' + d.days.map(x =>
        '<option value="' + x.date + '">' + x.date.slice(4, 6) + '/' + x.date.slice(6) +
        ' (' + x.n + '首板·' + x.lian + '连板' + (x.pending ? '·' + x.pending + '待验证' : '') + ')</option>').join('');
      lian2State.inited = true;
    }
    renderLian2Quick();
    renderReviewAlerts();
  }
  function renderLian2Stats(rows) {
    const el = $('lian2Stats');
    if (!el) return;
    const d = lian2Data();
    const lian = rows.filter(r => r.is_lian).length;
    const high = rows.filter(r => r.level === '极高' || r.level === '高').length;
    const touch = rows.filter(r => r.d1_touch_2board).length;
    const broken = rows.filter(r => r.d1_broken_2board).length;
    const pending = rows.filter(r => r.pending).length;
    const verified = rows.length - pending;
    el.innerHTML = [
      ['首板样本', rows.length, ''],
      ['连板', lian + ' (' + (verified ? Math.round(lian / verified * 100) : 0) + '%)', 'up'],
      ['高预测分', high, 'up'],
      ['二板炸板', broken + '/' + touch, 'up'],
      ['待验证', pending, '']
    ].map(([k, v, cls]) => '<div class="lian2-stat"><div class="v ' + cls + '">' + v + '</div><div class="k">' + k + '</div></div>').join('');
  }
  function renderLian2() {
    const el = $('lian2List');
    if (!el) return;
    const d = lian2Data();
    if (!d) { el.innerHTML = '<div class="empty">研究数据未加载</div>'; return; }
    initLian2Filters();
    let rows = d.rows.slice();
    // v35：快捷区间优先（最近一周 / 上个交易日待验证预测）
    if (lian2State.quick === 'last') {
      rows = rows.filter(r => r.date === (d.meta && d.meta.last_date));
    } else if (lian2State.quick === 'week') {
      const week = new Set(d.days.slice(0, 5).map(x => x.date));
      rows = rows.filter(r => week.has(r.date));
    }
    if (lian2State.day) rows = rows.filter(r => r.date === lian2State.day);
    if (lian2State.filter) rows = rows.filter(r => r.buy_point === lian2State.filter);
    const sortKey = lian2State.sort;
    rows.sort((a, b) => {
      if (sortKey === 'date') return b.date.localeCompare(a.date) || (b.score - a.score);
      if (sortKey === 'ret_open') return (b.ret_open || 0) - (a.ret_open || 0);
      if (sortKey === 'b2risk') return (b.b2risk || 0) - (a.b2risk || 0);
      return (b.score || 0) - (a.score || 0);
    });
    renderLian2Stats(rows);
    if (!rows.length) { el.innerHTML = '<div class="empty">无匹配样本</div>'; return; }
    const show = rows.slice(0, 60);
    el.innerHTML = show.map(r => {
      const det = (r.scoreDetail || []).map(x =>
        '<span class="l2tag ' + (x.v > 0 ? 'ok' : 'warn') + '">' + esc(x.name) + ' ' + (x.v > 0 ? '+' : '') + x.v + '</span>').join('');
      const b2det = (r.b2riskDetail || []).slice(0, 3).map(x =>
        '<span class="l2tag ' + (x.v > 0 ? 'warn' : 'ok') + '">' + esc(x.name) + '</span>').join('');
      const pend = !!r.pending;
      const live = pend ? lian2State.live[r.code] : null;   // v37：联网回填的实时竞价
      const hasLive = !!live;
      const dispOpen = hasLive ? live.ret_open : r.ret_open;
      const dispAuction = hasLive ? live.auction : r.auction;
      const dispBuy = hasLive ? live.buy_point : r.buy_point;
      const dispReason = hasLive ? live.buy_reason : r.buy_reason;
      const auctionCls = (pend && !hasLive) ? 'pending' : ((dispOpen || 0) >= 5 ? 'ok' : ((dispOpen || 0) < 0 ? 'warn' : 'gold'));
      const lianTag = pend
        ? (hasLive ? '<span class="l2tag ok">竞价已出·待收盘验证</span>' : '<span class="l2tag pending">待验证</span>')
        : (r.is_lian ? '<span class="l2tag ok">✓已连板</span>' : '<span class="l2tag">✗未连板</span>');
      const auctionTag = pend && !hasLive
        ? '<span class="l2tag pending">竞价待出 · ' + esc(r.auction || '') + '</span>'
        : '<span class="l2tag ' + auctionCls + '">竞价 ' + (dispOpen > 0 ? '+' : '') + (dispOpen || 0) + '% ' + esc(dispAuction || '') + '</span>';
      const m5tag = r.m5_bars ? '<span class="l2tag">守板' + (r.hold_ratio != null ? r.hold_ratio : '-') + '%·开板' + (r.breaks != null ? r.breaks : '-') + '次</span>' : '';
      const b2tag = pend ? '<span class="l2tag pending">二板风险待竞价</span>'
        : (r.d1_touch_2board
          ? '<span class="l2risk ' + r.b2riskLevel + '">二板' + (r.d1_broken_2board ? '炸板' : '封住') + '·风险' + r.b2risk + '</span>' : '');
      return '<div class="l2card lv-' + r.level + (pend && !hasLive ? ' pending' : '') + '" data-code="' + r.code + '" data-name="' + esc(r.name) + '">'
        + '<div class="l2top"><div><span class="l2code">' + esc(r.name) + '</span> <span class="l2name">' + r.code + '</span></div>'
        + '<div class="l2score ' + r.level + '">' + r.score + '</div></div>'
        + '<div class="l2row"><span class="l2date">' + (r.date ? r.date.slice(4, 6) + '/' + r.date.slice(6) : '') + '</span>'
        + '<span class="l2tag">首封 ' + esc((r.first_time || '-').slice(0, 5)) + (r.first_src === '5m' ? '≈' : '') + '</span>'
        + auctionTag + lianTag + '</div>'
        + '<div class="l2bar"><i class="' + r.level + '" style="width:' + r.score + '%;background:var(--' + (r.level === '极低' ? 'down' : r.level === '极高' || r.level === '高' ? 'up' : r.level === '中' ? 'gold' : 'down') + ')"></i></div>'
        + '<div class="l2row"><span class="l2buy ' + dispBuy + '">' + esc(dispBuy) + '</span>' + b2tag + m5tag
        + '<span class="l2tag">' + esc(r.board || '未映射') + '</span></div>'
        + '<div class="l2reason">' + (pend && !hasLive ? '竞价预案：' : hasLive ? '实时竞价：' : '') + esc(dispReason || '') + '</div>'
        + '<div class="l2detail"><b>预测因子：</b>' + det + '</div>'
        + (b2det ? '<div class="l2detail"><b>二板风险：</b>' + b2det + '</div>' : '')
        + '</div>';
    }).join('');
  }
  function setLian2Filter(type, val) {
    if (type === 'day') { lian2State.day = val; if (val) lian2State.quick = ''; }
    else if (type === 'filter') lian2State.filter = val;
    else if (type === 'sort') lian2State.sort = val;
    else if (type === 'quick') {
      lian2State.quick = val || '';
      lian2State.day = '';              // 快捷区间与具体日期互斥
      const sel = $('lian2Day'); if (sel) sel.value = '';
    }
    renderLian2Quick();
    renderLian2();
  }

  function setPower(on) {
    $('powerBtn').classList.toggle('on', on);
    $('powerText').textContent = on ? '监控中' : '启动';
  }

  function setInit(text, pct, show) {
    $('initBar').classList.toggle('show', !!show);
    if (text) $('initText').textContent = text;
    if (pct != null) $('initProgress').style.width = Math.round(pct) + '%';
  }

  function switchPage(name) {
    document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + name));
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.page === name));
    window.scrollTo(0, 0);
  }

  /* ---------- v29：板块详情弹层（点击预警中的板块 → 涨幅前十个股） ---------- */
  let bdCur = null;                 // {code, name, type, alert}
  const bdCache = new Map();        // code -> {ts, stocks, source}
  const BD_TTL = 60 * 1000;

  function bdFmtCap(v) {
    if (!v) return '--';
    return v >= 1e12 ? (v / 1e12).toFixed(2) + '万亿' : (v >= 1e8 ? (v / 1e8).toFixed(1) + '亿' : (v / 1e4).toFixed(0) + '万');
  }
  function bdIsOpen() { const m = $('boardDetailMask'); return !!(m && m.classList.contains('show')); }

  /** 板块类预警点击入口；type=board_kpl 时用开盘啦题材内涨停股 */
  function openBoardDetail(code, name, opts) {
    const o = opts || {};
    bdCur = { code, name, type: o.type || '', alert: o.alert || null };
    const mask = $('boardDetailMask');
    if (!mask) return;
    mask.classList.add('show');
    $('bdName').textContent = name || code;
    $('bdCode').textContent = code;
    $('bdTag').textContent = (o.type === 'board_kpl' || /^KPL_/.test(code)) ? '题材内涨停股' : '板块涨幅前十';
    // v28 备注：首封股 + 核心大市值股
    const bd = o.alert && (o.alert.boardDetail || null);
    const kpl = o.alert && o.alert.kpl;
    let remark = '';
    if (bd && bd.firstSeal) remark += '最先涨停：' + esc(bd.firstSeal.name) + ' ' + esc(bd.firstSeal.firstTime);
    if (bd && bd.cores && bd.cores.length) remark += (remark ? '　｜　' : '') + '核心大市值：' + bd.cores.map(c => esc(c.name)).join('、');
    // v30：联动核心个股摘要
    if (bd && bd.linkedCores && bd.linkedCores.length) {
      remark += (remark ? '　｜　' : '') + '联动核心：'
        + bd.linkedCores.map(c => esc(c.name) + ' ' + sign(c.chg, 1) + '%').join('、');
    }
    if (!remark && kpl && kpl.reason) remark = '催化：' + esc(kpl.reason);
    $('bdRemark').innerHTML = remark;
    $('bdRemark').style.display = remark ? 'block' : 'none';
    loadBoardDetail(false);
  }
  function closeBoardDetail() {
    const mask = $('boardDetailMask');
    if (mask) mask.classList.remove('show');
    bdCur = null;
  }
  /** 拉成分股涨幅前十；强制刷新时清 API 缓存 */
  async function loadBoardDetail(force) {
    if (!bdCur) return;
    const { code, name, type, alert } = bdCur;
    const isKpl = type === 'board_kpl' || /^KPL_/.test(code);
    $('bdList').innerHTML = '<div class="empty">正在加载板块成分股…</div>';
    $('bdSummary').textContent = '板块数据加载中…';
    let stocks = [], source = '东方财富';
    try {
      if (isKpl) {
        // 开盘啦题材：无东财板块代码，用题材内涨停股
        const ts = (alert && alert.kpl && alert.kpl.topStocks) || [];
        stocks = ts.slice(0, 10).map(s => ({ code: s.code, name: s.name, chg: s.chg, marketCap: 0, volRatio: 0, mainNet: 0 }));
        source = '开盘啦题材榜';
      } else {
        if (force && typeof API !== 'undefined' && API.clearCache) API.clearCache();
        const hit = !force && bdCache.get(code);
        if (hit && Date.now() - hit.ts < BD_TTL) { stocks = hit.stocks; source = hit.source; }
        else {
          const list = typeof API !== 'undefined' && API.fetchBoardTopStocks
            ? await API.fetchBoardTopStocks(code, 10) : [];
          stocks = (list || []).slice().sort((a, b) => (b.chg || 0) - (a.chg || 0)).slice(0, 10);
          bdCache.set(code, { ts: Date.now(), stocks, source });
        }
      }
    } catch (e) {
      $('bdList').innerHTML = '<div class="empty">板块成分股加载失败：' + esc(e && e.message || '网络异常') + '</div>';
      return;
    }
    if (!bdCur || bdCur.code !== code) return;   // 期间已切换板块
    const chg = alert ? alert.chg : 0;
    // v30：联动核心个股（当日同步放量上涨的成分股）——弹层内打标并补展示涨幅榜外的核心股
    const linked = (alert && (alert.linkedCores || (alert.boardDetail && alert.boardDetail.linkedCores))) || [];
    const linkedSet = new Set(linked.map(x => x.code));
    const shownSet = new Set(stocks.map(s => s.code));
    const extra = linked.filter(x => !shownSet.has(x.code));
    $('bdSummary').innerHTML = '板块涨幅 <b class="' + signCls(chg) + '">' + sign(chg, 1) + '%</b>'
      + ' · 已展示 <b>' + stocks.length + '</b> 只' + (isKpl ? '题材涨停股' : '涨幅居前成分股')
      + (linked.length ? ' · 联动核心 <b>' + linked.length + '</b> 只' : '')
      + ' · 来源 ' + esc(source);
    if (!stocks.length && !extra.length) { $('bdList').innerHTML = '<div class="empty">暂无成分股数据（行情接口可能限流），稍后点「刷新」重试</div>'; return; }
    const firstCode = (alert && alert.boardDetail && alert.boardDetail.firstSeal && alert.boardDetail.firstSeal.code) || '';
    const rowHTML = (s, rank) => {
      const cap = bdFmtCap(s.marketCap);
      const badge = (s.code === firstCode ? '<span class="bd-first">首封</span>' : '')
        + (linkedSet.has(s.code) ? '<span class="bd-linked">联动</span>' : '');
      return '<div class="bd-item" data-code="' + esc(s.code) + '" data-name="' + esc(s.name) + '">'
        + '<span class="bd-rank">' + rank + '</span>'
        + '<span class="bd-name"><b>' + esc(s.name) + '</b><small>' + esc(s.code) + '</small>' + badge + '</span>'
        + '<span class="bd-chg ' + signCls(s.chg) + '">' + sign(s.chg, 2) + '%</span>'
        + '<span class="bd-cap">' + (cap !== '--' ? esc(cap) : '--') + '</span>'
        + '</div>';
    };
    let html = stocks.map((s, i) => rowHTML(s, i + 1)).join('');
    if (extra.length) html += '<div class="bd-group">联动核心个股（涨幅榜外）</div>'
      + extra.map(x => rowHTML(x, '·')).join('');
    $('bdList').innerHTML = html;
  }
  function bindBoardDetail() {
    const mask = $('boardDetailMask');
    if (!mask) return;
    const close = $('boardDetailClose');
    if (close) close.addEventListener('click', closeBoardDetail);
    mask.addEventListener('click', e => { if (e.target === mask) closeBoardDetail(); });
    const rf = $('boardDetailRefresh');
    if (rf) rf.addEventListener('click', () => { bdCache.delete(bdCur && bdCur.code); loadBoardDetail(true); });
    const ths = $('boardDetailThs');
    if (ths) ths.addEventListener('click', () => {
      if (!bdCur) return;
      const bridge = window.AndroidBridge;
      if (bridge && bridge.openThs) bridge.openThs(bdCur.code, '', bdCur.name);
      else if (!/^KPL_/.test(bdCur.code)) window.open('https://stockpage.10jqka.com.cn/bk/' + bdCur.code + '/', '_blank');
    });
    const list = $('bdList');
    if (list) list.addEventListener('click', e => {
      const item = e.target.closest('[data-code]');
      if (item && typeof Detail !== 'undefined') Detail.open({ code: item.getAttribute('data-code'), name: item.getAttribute('data-name') });
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && bdIsOpen()) closeBoardDetail(); });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  return {
    $, renderIndex, renderAlerts, renderPool, renderRules, renderThresholds, renderConditionSettings, renderBoards,
    renderNotifyOptions, renderLogs, renderRecord, renderAuction, renderSellMonitor, renderHomeSell, setHomeSellMode,
    renderReview, renderAuctionJudge, renderSnapshot, renderRisk, renderLian2, setLian2Filter, refreshLian2Auction, renderReviewAlerts, setPower, setInit, switchPage,
    openBoardDetail, closeBoardDetail, loadBoardDetail, bindBoardDetail, bdIsOpen,
    setFilter(f) { currentFilter = f; },
    setLogFilter(f) { currentLogFilter = f; },
    setBoardType,
    setSort(s) { poolSort = s; lastPoolFingerprint = ''; },
    setSearch(s) { searchText = s; lastPoolFingerprint = ''; }
  };
})();
