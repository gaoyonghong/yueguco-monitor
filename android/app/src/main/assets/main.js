/* ============================================================
 * main.js — 入口（v2 秒开优化 + 日志）
 * ============================================================ */
(function () {

  function bindEvents() {
    UI.$('powerBtn').addEventListener('click', () => {
      if (Engine.state.running) Engine.stop();
      else Engine.start();
    });

    document.querySelectorAll('.tab').forEach(t => {
      t.addEventListener('click', () => {
        UI.switchPage(t.dataset.page);
        if (t.dataset.page === 'log') UI.renderLogs();
        if (t.dataset.page === 'record') { UI.renderSellMonitor(); UI.renderRecord(); }
        if (t.dataset.page === 'auction') UI.renderAuction();
        if (t.dataset.page === 'boards') { UI.setBoardType('industry'); UI.renderSnapshot(Engine.snapshot()); }
        if (t.dataset.page === 'risk') UI.renderRisk();
        if (t.dataset.page === 'lian2') UI.renderLian2();
        if (t.dataset.page === 'review') UI.renderReview();
      });
    });

    document.querySelectorAll('.chip[data-filter]').forEach(c => {
      c.addEventListener('click', () => {
        document.querySelectorAll('.chip[data-filter]').forEach(x => x.classList.remove('active'));
        c.classList.add('active');
        UI.setFilter(c.dataset.filter);
        UI.renderAlerts(Engine.state.alerts);
      });
    });

    document.querySelectorAll('.chip[data-logfilter]').forEach(c => {
      c.addEventListener('click', () => {
        document.querySelectorAll('.chip[data-logfilter]').forEach(x => x.classList.remove('active'));
        c.classList.add('active');
        UI.setLogFilter(c.dataset.logfilter);
        UI.renderLogs();
      });
    });

    UI.$('logClear').addEventListener('click', () => {
      if (confirm('确定清空全部日志吗？此操作不可恢复。')) { LOG.clear(); UI.renderLogs(); }
    });
    UI.$('logExport').addEventListener('click', () => {
      const text = LOG.exportText();
      if (!text) { alert('暂无日志可导出'); return; }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => alert('日志已复制到剪贴板')).catch(() => fallbackDownload(text));
      } else fallbackDownload(text);
    });

    UI.$('searchInput').addEventListener('input', e => {
      UI.setSearch(e.target.value.trim());
      UI.renderPool(Engine.snapshot().stocks);
    });
    UI.$('sortSelect').addEventListener('change', e => {
      UI.setSort(e.target.value);
      UI.renderPool(Engine.snapshot().stocks);
    });

    [['optNotify', 'notify'], ['optSound', 'sound'], ['optVibrate', 'vibrate']].forEach(([id, key]) => {
      UI.$(id).addEventListener('change', e => Notify.setOption(key, e.target.checked));
    });
    UI.$('reqPerm').addEventListener('click', async () => {
      const r = await Notify.requestPermission();
      UI.$('reqPerm').textContent = r === 'granted' ? '✓ 通知权限已开启' : '请在系统设置中允许通知';
    });

    // 首板记录
    UI.$('recCapture').addEventListener('click', async () => {
      UI.$('recCapture').textContent = '记录中…';
      try {
        const r = await Record.captureToday();
        alert(r.msg);
        UI.renderRecord();
      } catch (e) { alert('记录失败：' + (e.message || '网络异常')); }
      finally { UI.$('recCapture').textContent = '记录今日首板'; }
    });
    UI.$('recFill').addEventListener('click', async () => {
      UI.$('recFill').textContent = '结算中…';
      try {
        const r = await Record.fillReturns();
        let msg;
        if (r.filled) {
          msg = '已结算 ' + r.filled + ' 笔收益'
            + (r.corrected ? '（其中 ' + r.corrected + ' 笔按当日分时回放校正为峰值回落止盈）' : '');
        } else if (r.pending) {
          msg = r.pending + ' 笔待次日开盘数据，暂无法结算';
        } else {
          msg = '全部记录已结算，暂无新增待结算';
        }
        alert(msg);
        UI.renderRecord();
      } catch (e) { alert('结算失败：' + (e.message || '网络异常')); }
      finally { UI.$('recFill').textContent = '结算收益'; }
    });
    UI.$('recExport').addEventListener('click', () => {
      const csv = Record.exportCSV();
      try {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = '每日首板前两只_' + new Date().toISOString().slice(0, 10) + '.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      } catch (e) { alert('导出失败：' + e.message); }
    });
    // 首板记录项点击 → 分时详情
    UI.$('recList').addEventListener('click', e => {
      const item = e.target.closest('[data-code]');
      if (item) Detail.open({ code: item.getAttribute('data-code') });
    });
    // 卖出策略监控开关
    const sellToggle = UI.$('sellToggle');
    if (sellToggle) sellToggle.addEventListener('click', () => {
      if (typeof SellMonitor === 'undefined') return;
      const on = SellMonitor.setEnabled(!SellMonitor.enabled());
      alert(on ? '卖出策略监控已开启：T+1 到点自动报警（低开峰值回落止盈/平开回落止盈/高开条件博连板否则峰值回落止盈）'
               : '卖出策略监控已关闭');
      UI.renderSellMonitor();
    });
    // 卖出监控列表点击 → 分时详情
    const sellList = UI.$('sellWatchList');
    if (sellList) sellList.addEventListener('click', e => {
      const item = e.target.closest('[data-code]');
      if (item) Detail.open({ code: item.getAttribute('data-code') });
    });

    // 首页个股推荐卖出模式：选择项 + 点击个股看分时
    const homeSellMode = UI.$('homeSellMode');
    if (homeSellMode) homeSellMode.addEventListener('change', e => {
      UI.setHomeSellMode(e.target.value);
      if (typeof LOG !== 'undefined') LOG.add({ type: 'event', message: '首页卖出推荐模式切换为：' + e.target.options[e.target.selectedIndex].text });
    });
    const homeSellList = UI.$('homeSellList');
    if (homeSellList) homeSellList.addEventListener('click', e => {
      const item = e.target.closest('[data-code]');
      if (item) Detail.open({ code: item.getAttribute('data-code') });
    });

    // 手动立即刷新行情
    UI.$('qsRefresh').addEventListener('click', () => {
      UI.$('qsText').textContent = '正在刷新行情…';
      API.clearCache();
      Engine.tick();
      if (Engine.state.running) Engine.scanBoardWatch();
    });

    // 股池页手动更新：强制清缓存重拉行情与日K指标，刷新列表
    const poolRefresh = UI.$('poolRefresh');
    if (poolRefresh) poolRefresh.addEventListener('click', async () => {
      poolRefresh.textContent = '更新中…'; poolRefresh.disabled = true;
      try {
        API.clearCache();
        await Engine.loadDailyAll(null, true);   // 强制重算60日分位/乖离
        await Engine.tick();                     // 拉最新行情 + 重渲染
        const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
        const up = UI.$('poolUpdated');
        if (up) { up.style.display = 'block'; up.textContent = '↻ 股池已更新 ' + t + ' · 行情与指标均为最新'; }
        if (typeof LOG !== 'undefined') LOG.add({ type: 'system', message: '股池手动更新：' + t });
      } catch (e) {
        alert('股池更新失败：' + (e.message || '网络异常'));
      } finally {
        poolRefresh.textContent = '↻ 更新'; poolRefresh.disabled = false;
      }
    });

    // ===== 板块监控：行业/概念切换 =====
    document.querySelectorAll('.chip[data-boardtype]').forEach(c => {
      c.addEventListener('click', () => {
        document.querySelectorAll('.chip[data-boardtype]').forEach(x => x.classList.remove('active'));
        c.classList.add('active');
        UI.setBoardType(c.dataset.boardtype);
        UI.renderSnapshot(Engine.snapshot());
      });
    });
    // 点击板块 → 跳转同花顺板块行情（复制板块名便于搜索）
    const boardList = UI.$('boardList');
    if (boardList) boardList.addEventListener('click', e => {
      const item = e.target.closest('.board-item');
      if (!item) return;
      const bcode = item.dataset.board || '';
      const bname = item.dataset.bname || '';
      const bridge = window.AndroidBridge;
      if (bridge && bridge.openThs) {
        bridge.openThs(bcode, '', bname);   // type=board：复制板块名并打开同花顺
      } else if (bcode) {
        window.open('https://stockpage.10jqka.com.cn/bk/' + bcode + '/', '_blank');
      }
    });

    // ===== 竞价选股 =====
    let aucThreshold = 4;
    document.querySelectorAll('.chip[data-aucthr]').forEach(c => {
      c.addEventListener('click', async () => {
        document.querySelectorAll('.chip[data-aucthr]').forEach(x => x.classList.remove('active'));
        c.classList.add('active');
        aucThreshold = parseFloat(c.dataset.aucthr);
        await runAuctionScan(aucThreshold, false);
      });
    });
    UI.$('aucScan').addEventListener('click', () => runAuctionScan(aucThreshold, true));
    UI.$('aucExport').addEventListener('click', () => {
      const csv = Auction.exportCSV();
      if (!csv) { alert('暂无竞价扫描数据'); return; }
      try {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = '竞价选股_' + new Date().toISOString().slice(0, 10) + '.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      } catch (e) { alert('导出失败：' + e.message); }
    });
    UI.$('aucList').addEventListener('click', e => {
      const item = e.target.closest('[data-code]');
      if (item) Detail.open({ code: item.getAttribute('data-code') });
    });

    // ===== 每日复盘 =====
    const rvGen = UI.$('rvGen');
    if (rvGen) rvGen.addEventListener('click', async () => {
      rvGen.textContent = '刷新中…';
      rvGen.disabled = true;
      try {
        // 刷新前主动跑一次行情 tick，确保指数/个股快照不过期
        if (typeof Engine.tick === 'function') {
          try { await Engine.tick(); } catch (e) {}
        }
        const s = Engine.snapshot();
        const r = await Review.build({
          index: s.index,
          majorIndices: s.majorIndices,
          stocks: s.stocks,
          indicators: Engine.state.indicators
        }, true); // force=true 强制清缓存重拉
        UI.renderReview();
        const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
        const up = UI.$('rvUpdated');
        if (up) { up.style.display = 'block'; up.textContent = '↻ 已刷新 ' + t + ' · 数据为最新行情'; }
        alert('复盘已刷新：' + r.level + '（' + r.scores.total + '分）· ' + r.framework + ' · 建议' + r.position + '仓位');
        if (typeof LOG !== 'undefined') LOG.add({ type: 'system', message: '每日复盘刷新：' + r.level + ' ' + r.scores.total + '分 · ' + r.framework });
      } catch (e) {
        alert('复盘刷新失败：' + (e.message || '网络异常，请稍后重试'));
      } finally {
        rvGen.textContent = '↻ 刷新复盘';
        rvGen.disabled = false;
      }
    });
    ['rvCore', 'rvRecommend', 'rvTop10', 'rvAuctionWatch', 'rvWatchlist'].forEach(id => {
      const el = UI.$(id);
      if (el) el.addEventListener('click', e => {
        const item = e.target.closest('[data-code]');
        if (item) Detail.open({ code: item.getAttribute('data-code') });
      });
    });

    // 竞价超预期判定：拉取复盘观察池的实时竞价行情并判定
    const rvAucBtn = UI.$('rvAuctionBtn');
    if (rvAucBtn) rvAucBtn.addEventListener('click', async () => {
      const r = typeof Review !== 'undefined' ? Review.latest() : null;
      if (!r || !r.auctionWatch || !r.auctionWatch.length) {
        alert('请先生成复盘，再执行竞价判定'); return;
      }
      rvAucBtn.textContent = '判定中…'; rvAucBtn.disabled = true;
      try {
        const secids = r.auctionWatch.map(w =>
          (String(w.code).charAt(0) === '6' ? '1.' : '0.') + w.code);
        const quotes = await API.fetchQuotes(secids);
        const j = Review.checkAuction(quotes, r.auctionWatch);
        UI.renderAuctionJudge(j);
        if (typeof LOG !== 'undefined') LOG.add({ type: 'system', message: '竞价判定：' + j.level + ' · ' + j.superCount + '只超预期' });
      } catch (e) {
        alert('竞价判定失败：' + (e.message || '网络异常'));
      } finally {
        rvAucBtn.textContent = '拉取竞价判定'; rvAucBtn.disabled = false;
      }
    });

    // ===== 通达信自定义板块切换 =====
    const bs = UI.$('blockSelect');
    if (bs && typeof TDX_BLOCKS !== 'undefined') {
      bs.innerHTML = TDX_BLOCKS.blocks.map(b =>
        '<option value="' + b.key + '">' + b.name + ' (' + b.count + ')</option>'
      ).join('');
      bs.value = Engine.state.poolSource || 'YGC';
      bs.addEventListener('change', e => {
        Engine.setPoolSource(e.target.value);
        const blk = TDX_BLOCKS.blocks.find(b => b.key === e.target.value);
        UI.$('blockInfo').textContent = '已切换：' + (blk ? blk.name + ' ' + blk.count + '只' : e.target.value) + ' · 正在加载行情';
      });
    }
    UI.$('customAdd').addEventListener('click', () => {
      const code = UI.$('customCode').value.trim();
      const name = UI.$('customName').value.trim();
      const r = Engine.addCustomStock(code, name);
      alert(r.msg);
      if (r.ok) { UI.$('customCode').value = ''; UI.$('customName').value = ''; }
    });
    UI.$('pollSelect').addEventListener('change', e => Engine.setPollInterval(parseInt(e.target.value)));
    UI.$('minuteSelect').addEventListener('change', e => Engine.setMinuteInterval(parseInt(e.target.value)));
    UI.$('sourceSelect').addEventListener('change', e => {
      API.setDataSource(e.target.value);
      API.clearCache();
      const nm = { auto: '自动择优', ths: '同花顺', east: '东方财富', tx: '腾讯' }[e.target.value] || e.target.value;
      alert('数据源已切换为' + nm + '，正在重新加载');
      showAutoSrcStatus();
      Engine.tick();
    });
    function showAutoSrcStatus() {
      const el = UI.$('autoSrcStatus'); if (!el) return;
      const src = API.getDataSource();
      if (src !== 'auto') { el.textContent = '当前固定源：' + ({ east: '东方财富', ths: '同花顺', tx: '腾讯' }[src] || src); return; }
      el.textContent = '正在探测最快数据源…';
      API.ensureAutoOrder(true).then(order => {
        const nm = { tx: '腾讯', east: '东方财富', ths: '同花顺' };
        const h = API.quoteSourceHealth ? API.quoteSourceHealth() : null;
        const speedTag = h ? ' · 涨速：' + (h.speedSource === 'tx_calc' ? '腾讯自算' : h.speedSource === 'sina_calc' ? '新浪自算' : '东财f22兜底') : '';
        const earlyTag = h && h.earlySession ? ' · ⚡早盘加密(1s + 短窗快评)' : '';
        el.textContent = '当前生效：腾讯三端点 → 新浪 → 东财（自动择优 ' + (order[0] ? nm[order[0]] : order[0]) + '）' + speedTag + earlyTag;
      });
    }
    setTimeout(showAutoSrcStatus, 300);

    // ===== v33：通达信桥接（股池同步 / 公式信号）=====
    const bridgeSave = UI.$('bridgeSave');
    if (bridgeSave) bridgeSave.addEventListener('click', () => {
      const url = (UI.$('bridgeUrl').value || '').trim();
      Engine.setBridgeUrl(url);
      const chosen = (UI.$('bridgeBlock').value || 'YGC').trim();
      Engine.setBridgePoolBlock(chosen);
      UI.renderSnapshot(Engine.snapshot());
      alert(url ? '桥接地址已保存：' + url : '桥接已关闭（地址留空）');
      // 有桥接地址时拉取通达信真实板块列表填充下拉（含选股结果落板块）
      if (url && API.fetchTdxBlocks) {
        API.fetchTdxBlocks(url).then(blocks => {
          const bb = UI.$('bridgeBlock');
          if (!bb || !blocks.length) return;
          const cur = Engine.state.bridgePoolBlock;
          bb.innerHTML = blocks.map(b => '<option value="' + b.key + '">' + b.name + ' (' + b.count + ')</option>').join('');
          bb.value = cur;
          UI.renderSnapshot(Engine.snapshot());
        }).catch(() => {});
      }
    });
    const bridgeSync = UI.$('bridgeSync');
    if (bridgeSync) bridgeSync.addEventListener('click', async () => {
      // 先保存当前输入，避免用户改了地址没点保存
      Engine.setBridgeUrl((UI.$('bridgeUrl').value || '').trim());
      Engine.setBridgePoolBlock((UI.$('bridgeBlock').value || 'YGC').trim());
      bridgeSync.textContent = '同步中…'; bridgeSync.disabled = true;
      try {
        const r = await Engine.syncPoolFromTdx();
        alert(r.msg);
        UI.renderSnapshot(Engine.snapshot());
        // 重建板块下拉（若同步了新板块）
        const bs = UI.$('blockSelect');
        if (bs && typeof TDX_BLOCKS !== 'undefined') bs.value = Engine.state.poolSource || 'YGC';
      } catch (e) {
        alert('同步异常：' + (e.message || e));
      } finally {
        bridgeSync.textContent = '⇅ 从通达信同步股池'; bridgeSync.disabled = false;
      }
    });
    const bridgeRestore = UI.$('bridgeRestore');
    if (bridgeRestore) bridgeRestore.addEventListener('click', () => {
      if (!confirm('恢复APP内置股池？将清除从通达信同步的股池快照。')) return;
      Engine.restoreBuiltinPool();
      UI.renderSnapshot(Engine.snapshot());
      alert('已恢复内置股池');
    });
    UI.$('alertClear').addEventListener('click', () => {
      if (confirm('确定清空本地预警历史吗？清空后已保存的信号时间将丢失。')) {
        Engine.clearAlertHistory();
        UI.renderSnapshot(Engine.snapshot());
        alert('已清空');
      }
    });

    // 点击股票（股池/预警）→ 打开分时详情；v29：板块类预警 → 板块涨幅前十弹层
    function onStockClick(e) {
      const bd = e.target.closest('[data-boardcode]');
      if (bd) {
        const code = bd.dataset.boardcode;
        const name = bd.dataset.boardname;
        const type = bd.dataset.boardtype;
        const alert = (Engine.state.alerts || []).find(a => a.code === code && a.type === type) || null;
        UI.openBoardDetail(code, name, { type, alert });
        return;
      }
      const item = e.target.closest('[data-code]');
      if (!item) return;
      const code = item.getAttribute('data-code');
      const name = item.getAttribute('data-name');
      if (code) Detail.open({ code, name });
    }
    ['alertFeed', 'alertList', 'poolList', 'riskList', 'lian2List'].forEach(id => {
      const el = UI.$(id);
      if (el) el.addEventListener('click', onStockClick);
    });

    // 风控页手动刷新：重算全池风险分
    const riskRefresh = UI.$('riskRefresh');
    if (riskRefresh) riskRefresh.addEventListener('click', () => {
      UI.renderRisk();
      riskRefresh.textContent = '✓ 已刷新';
      setTimeout(() => { riskRefresh.textContent = '↻ 刷新'; }, 1200);
    });

    // v34 连板研究页：筛选/排序/刷新
    const l2Day = UI.$('lian2Day'), l2Filter = UI.$('lian2Filter'), l2Sort = UI.$('lian2Sort');
    if (l2Day) l2Day.addEventListener('change', e => UI.setLian2Filter('day', e.target.value));
    if (l2Filter) l2Filter.addEventListener('change', e => UI.setLian2Filter('filter', e.target.value));
    if (l2Sort) l2Sort.addEventListener('change', e => UI.setLian2Filter('sort', e.target.value));
    // v35：最近一周 / 上个交易日待验证预测 快捷入口
    const l2Quick = UI.$('lian2Quick');
    if (l2Quick) l2Quick.addEventListener('click', e => {
      const b = e.target.closest('.qbtn');
      if (b) UI.setLian2Filter('quick', b.dataset.quick || '');
    });
    const lian2Refresh = UI.$('lian2Refresh');
    if (lian2Refresh) lian2Refresh.addEventListener('click', async () => {
      lian2Refresh.textContent = '⟳ 拉竞价…';
      UI.renderLian2();
      let msg = '✓ 已刷新';
      if (UI.refreshLian2Auction) {
        try {
          const r = await UI.refreshLian2Auction();
          msg = r.ok ? (r.n ? '✓ 竞价已回填' : '✓ 已刷新') : '⚠ ' + (r.msg || '重试');
        } catch (e) { msg = '⚠ 网络异常'; }
      }
      lian2Refresh.textContent = msg;
      setTimeout(() => { lian2Refresh.textContent = '↻ 刷新'; }, 2000);
    });

    let lastTouch = 0;
    document.addEventListener('touchend', e => {
      const now = Date.now();
      // 分时弹层内的触摸不拦截（需要十字光标拖动）
      if (Detail.isOpen() && e.target.closest('#detailChart')) return;
      if (now - lastTouch < 300) e.preventDefault();
      lastTouch = now;
    }, { passive: false });
  }

  function fallbackDownload(text) {
    try {
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '月股池预警日志_' + new Date().toISOString().slice(0, 10) + '.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) { alert('导出失败：' + e.message); }
  }

  /** 执行竞价扫描（manual=是用户点击，显示反馈） */
  async function runAuctionScan(threshold, manual) {
    const btn = UI.$('aucScan');
    if (manual && btn) { btn.textContent = '扫描中…'; btn.disabled = true; }
    try {
      const r = await Auction.scan(threshold);
      if (manual) alert(r.ok ? ('扫描完成：' + r.count + ' 只竞价涨幅>' + threshold + '%，其中昨首板 ' + r.firstCount + ' 只') : (r.msg || '扫描失败'));
      UI.renderAuction();
    } catch (e) {
      if (manual) alert('扫描失败：' + (e.message || '网络异常'));
    } finally {
      if (manual && btn) { btn.textContent = '立即扫描'; btn.disabled = false; }
    }
  }

  function registerCallbacks() {
    Engine.on('update', s => UI.renderSnapshot(s));
    Engine.on('status', msg => {
      if (msg.type === 'running') UI.setPower(msg.data);
      if (msg.type === 'error') console.warn('监控异常:', msg.data);
    });
    Engine.on('alert', () => {});
    // 卖出策略信号：首板页可见时自动刷新监控列表
    if (typeof SellMonitor !== 'undefined') {
      SellMonitor.on('signal', () => {
        const page = document.getElementById('page-record');
        if (page && page.classList.contains('active')) UI.renderSellMonitor();
        UI.renderHomeSell();
      });
      SellMonitor.on('update', () => {
        const page = document.getElementById('page-record');
        if (page && page.classList.contains('active')) UI.renderSellMonitor();
        UI.renderHomeSell();
      });
    }
    // 日志变化自动刷新（若日志页可见）
    LOG.onChange(() => {
      const page = document.getElementById('page-log');
      if (page && page.classList.contains('active')) UI.renderLogs();
    });
  }

  async function initData() {
    if (Engine.cacheHit) {
      UI.setInit('已加载本地指标缓存 · 正在刷新行情…', 100, true);
      setTimeout(() => UI.setInit('', 0, false), 1000);
    } else {
      UI.setInit('正在加载月股池历史数据…', 5, true);
      // 【防卡死】无论日K是否完成，3秒后强制收起加载条，行情照常展示
      setTimeout(() => UI.setInit('', 0, false), 3000);
    }

    // 打开APP即启动常驻行情轮询，与"启动监控"按钮解耦
    Engine.startTicker();

    // 均线 + 首帧行情（MA加载完会 emit update 立即刷新UI）
    Engine.loadIndexMA().catch(() => {});

    // 竞价自动扫描：交易时段每5分钟执行一次（首次延迟3秒避免与行情争抢）
    setTimeout(() => {
      runAuctionScan(4, false);
      setInterval(() => {
        const d = new Date();
        const hm = d.getHours() * 100 + d.getMinutes();
        const isTrade = (hm >= 925 && hm <= 1130) || (hm >= 1300 && hm <= 1500);
        if (isTrade) runAuctionScan(4, false);
      }, 5 * 60 * 1000);
    }, 3000);

    // 日K线后台渐进刷新（完全后台，不阻塞首屏；失败静默）
    Engine.loadDailyAll((done, total) => {
      if (done % 20 === 0 || done === total) {
        const poolN = Engine.state.poolSource === 'custom' ? Engine.state.customPool.length : 125;
        UI.setInit('后台更新历史K线… ' + done + '/' + total, done / total * 100, true);
      }
    }, false).then(n => {
      UI.setInit('历史数据就绪 · ' + n + ' 只', 100, true);
      setTimeout(() => UI.setInit('', 0, false), 800);
    }).catch(() => {
      UI.setInit('', 0, false);
    });
  }

  function registerSW() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  /** v45：统一版本号渲染到顶栏徽标、浏览器标题与说明页 */
  function renderVersion() {
    const ver = (typeof APP_VERSION !== 'undefined' && APP_VERSION)
      ? APP_VERSION : (typeof CONFIG !== 'undefined' && CONFIG.version ? CONFIG.version : 'v45');
    const tag = UI.$('appVer');
    if (tag) tag.textContent = ver;
    if (document.title.indexOf(ver) < 0) document.title = '月股池 · 实时打板监控 ' + ver;
    const detail = UI.$('appVerDetail');
    if (detail) detail.textContent = ver + ' · 离线缓存 ygc-monitor-' + ver
      + ' · 日期 ' + new Date().toLocaleDateString('zh-CN');
  }

  document.addEventListener('DOMContentLoaded', () => {
    renderVersion();
    Detail.bind();
    UI.bindBoardDetail();
    UI.renderRules();
    UI.renderThresholds();
    UI.renderConditionSettings();
    UI.renderNotifyOptions();
    UI.renderLogs();
    UI.renderSellMonitor();
    UI.renderRecord();
    UI.renderAuction();
    UI.renderReview();
    bindEvents();
    registerCallbacks();
    UI.renderSnapshot(Engine.snapshot());
    registerSW();
    initData();
  });
})();
