/* ============================================================
 * detail.js — 分时详情弹层控制器
 * 点击股票 → 东财分时 + 五档 + 系统信号 + 同花顺跳转
 * ============================================================ */
const Detail = (() => {

  const $ = id => document.getElementById(id);
  let cur = null;            // 当前股票 {code, name, mkt, secid, pos60, bias}
  let trend = null;
  let cursor = -1;
  let timer = null;
  let loading = false;
  // v31：详情弹层独立分时数据源（默认东财，与全局分时/日K源解耦，持久化）
  let detailSource = 'east';
  try {
    const saved = localStorage.getItem('ygc_detail_src');
    if (['east', 'ths', 'tx'].indexOf(saved) >= 0) detailSource = saved;
  } catch (e) {}
  const SRC_NAME = { east: '东方财富', ths: '同花顺', tx: '腾讯' };

  function fmt(v, n = 2) { return (v == null || isNaN(v)) ? '--' : Number(v).toFixed(n); }
  function sign(v, n = 2) { return (v > 0 ? '+' : '') + fmt(v, n); }
  function cls(v) { return v > 0 ? 'up' : (v < 0 ? 'down' : ''); }
  function fmtVol(v) {
    if (!v || v <= 0) return '--';
    if (v >= 1e8) return (v / 1e8).toFixed(2) + '亿';
    if (v >= 1e4) return (v / 1e4).toFixed(1) + '万';
    return String(Math.round(v));
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function isOpen() { return $('detailMask').classList.contains('show'); }

  /** 从月股池/预警调用：open({code,name,mkt,pos60,bias}) */
  function open(info) {
    if (!info || !info.code) return;
    const poolItem = Engine && Engine.snapshot && Engine.snapshot().stocks
      ? Engine.snapshot().stocks.find(s => s.code === info.code) : null;
    cur = {
      code: info.code,
      name: info.name || (poolItem && poolItem.name) || info.code,
      mkt: info.mkt || (poolItem && poolItem.mkt) || (String(info.code).charAt(0) === '6' ? '1' : '0'),
      pos60: info.pos60 != null ? info.pos60 : (poolItem && poolItem.pos60),
      bias: info.bias != null ? info.bias : (poolItem && poolItem.bias)
    };
    cur.secid = (cur.mkt === '1' ? '1.' : '0.') + cur.code;
    cursor = -1;
    $('detailMask').classList.add('show');
    $('dName').textContent = cur.name;
    $('dCode').textContent = cur.code;
    $('chartCursor').textContent = '';
    renderSignal();
    refresh();
    // 异步加载板块联动数据
    if (!Engine.state.boards[cur.code]) {
      API.fetchStockBoards(cur.code, cur.mkt).then(bs => {
        if (!isOpen() || !cur || !bs || !bs.length) return;
        Engine.state.boards[cur.code] = bs;
        const bq = API.fetchBoardQuote(bs[0].code);
        const bt = API.fetchBoardTopStocks(bs[0].code, 8);
        return Promise.all([bq, bt]).then(([q, top]) => {
          if (q) Engine.state.boardQuotes[bs[0].code] = Object.assign(q, { top: top || [] });
          renderSignal();
        });
      }).catch(() => {});
    }
    startAuto();
  }

  function close() {
    $('detailMask').classList.remove('show');
    stopAuto();
    cur = null; trend = null; cursor = -1;
  }

  function renderSignal() {
    const el = $('detailSignal');
    if (!cur) { el.innerHTML = ''; return; }
    const low = cur.pos60 != null && cur.pos60 < CONFIG.thresholds.lowPos;
    const biasOK = cur.bias == null || cur.bias < CONFIG.thresholds.biasMax;
    const idx = (Engine.state.index || {});
    const mktOK = idx.chg > CONFIG.thresholds.marketUp;
    const sysB = low && mktOK;
    // 板块联动信息
    const bs = (Engine.state.boards && Engine.state.boards[cur.code]) || [];
    let boardHTML = '';
    if (bs.length) {
      const b = bs[0];
      const bq = (Engine.state.boardQuotes || {})[b.code];
      const coreUp = bq && bq.top ? bq.top.filter(x => x.chg >= CONFIG.thresholds.boardChgMin && x.volRatio >= CONFIG.thresholds.boardVolRatio).length : 0;
      boardHTML = '<div class="sg-row" style="margin-top:5px;border-top:1px solid var(--line);padding-top:5px">'
        + '<span>关联板块</span><b>' + esc(b.name) + ' ' + (bq ? sign(bq.chg, 1) + '%' : sign(b.chg, 1) + '%') + '</b></div>'
        + (bq ? '<div class="sg-row"><span>板块主力净流入</span><b class="' + (bq.mainNet > 0 ? 'ok' : 'no') + '">' + (bq.mainNet >= 1e8 ? (bq.mainNet/1e8).toFixed(2)+'亿' : (bq.mainNet/1e4).toFixed(0)+'万') + '</b></div>'
           + '<div class="sg-row"><span>核心股同步拉升</span><b class="' + (coreUp >= CONFIG.thresholds.boardCoreMin ? 'ok' : 'no') + '">' + coreUp + '/' + (bq.top||[]).length + '</b></div>' : '');
    }
    el.innerHTML = boardHTML + '<div class="sg-row"><span>系统B · 60日分位 &lt; ' + CONFIG.thresholds.lowPos + '%</span>'
      + '<b class="' + (low ? 'ok' : 'no') + '">' + (cur.pos60 != null ? fmt(cur.pos60, 0) + '%' : '--') + ' ' + (low ? '✓' : '✗') + '</b></div>'
      + '<div class="sg-row"><span>20日乖离 &lt; ' + CONFIG.thresholds.biasMax + '%</span>'
      + '<b class="' + (biasOK ? 'ok' : 'no') + '">' + (cur.bias != null ? sign(cur.bias, 1) + '%' : '--') + ' ' + (biasOK ? '✓' : '✗') + '</b></div>'
      + '<div class="sg-row"><span>大盘涨幅 &gt; ' + CONFIG.thresholds.marketUp + '%</span>'
      + '<b class="' + (mktOK ? 'ok' : 'no') + '">' + (idx.chg != null ? sign(idx.chg) + '%' : '--') + ' ' + (mktOK ? '✓' : '✗') + '</b></div>'
      + '<div class="sg-row" style="margin-top:5px;border-top:1px solid var(--line);padding-top:5px">'
      + '<span><b>系统信号</b></span><b class="' + (sysB ? 'ok' : 'no') + '">' + (sysB ? '满足条件 · 重点关注' : '不满足 · 观望') + '</b></div>';
    const tag = $('dTag');
    if (sysB) { tag.textContent = '系统B命中'; tag.className = 'd-tag hit'; }
    else if (low) { tag.textContent = '低位'; tag.className = 'd-tag low'; }
    else { tag.textContent = ''; tag.className = 'd-tag'; }
  }

  async function refresh() {
    if (!cur || loading) return;
    loading = true;
    // v31：详情用自己选择的数据源，不再跟随全局分时/日K源
    const src = detailSource;
    const srcName = SRC_NAME[src] || '东方财富';
    const dsrc = $('detailSrc');
    if (dsrc) dsrc.textContent = '分时数据：' + srcName + ' · 每15秒自动刷新';
    try {
      let tr = null;
      if (src === 'east') {
        // 东财 trends2：含均价线与分钟量，五档盘口同步展示
        tr = await API.fetchTrends(cur.code, cur.mkt);
      } else {
        // 同花顺/腾讯：强制按所选源取分时，不受全局设置影响
        const pts = await API.fetchMinute(cur.code, cur.mkt, src);
        if (pts && pts.length) {
          tr = { code: cur.code, mkt: cur.mkt, name: cur.name || '', points: pts.map(p => ({
            time: p.time, price: p.price, vol: 0, amt: p.cumAmt, avg: p.avg || p.price
          })) };
        }
      }
      if (!isOpen() || !cur) return;
      if (tr && tr.points && tr.points.length) {
        trend = tr;
        if (tr.name) { cur.name = tr.name; $('dName').textContent = tr.name; }
        drawChart();
      } else {
        $('chartHint').textContent = '分时数据暂不可用（非交易时段或接口限流）';
      }
      // 五档尽力而为（东财接口，同花顺源时仍尝试，失败降级）
      if (src === 'east') API.fetchDepth(cur.code, cur.mkt).then(renderDepth).catch(() => renderDepth(null));
      else renderDepth(null);
    } catch (e) {
      $('chartHint').textContent = '分时加载失败：' + (e.message || '网络异常');
    } finally {
      loading = false;
    }
  }

  function drawChart() {
    if (!trend) return;
    const pts = trend.points;
    const last = pts[pts.length - 1];
    const base = trend.preClose || pts[0].price;
    const dec = trend.decimal || 2;
    const chg = last.price - base;
    const pct = base ? chg / base * 100 : 0;
    const col = cls(chg);

    // 顶部报价
    $('dPrice').textContent = fmt(last.price, dec);
    $('dPrice').className = 'dq-price ' + col;
    $('dChg').textContent = sign(chg, dec);
    $('dChg').className = col;
    $('dPct').textContent = sign(pct) + '%';
    $('dPct').className = col;

    // 关键指标（从分时推导 + 实时快照）
    let hi = last.price, lo = last.price, volSum = 0, amtSum = 0;
    pts.forEach(p => { hi = Math.max(hi, p.price); lo = Math.min(lo, p.price); volSum += p.vol; amtSum += p.amt; });
    $('dOpen').textContent = fmt(pts[0].price, dec);
    $('dHigh').textContent = fmt(hi, dec);
    $('dLow').textContent = fmt(lo, dec);
    $('dPrev').textContent = fmt(base, dec);
    $('dVol').textContent = fmtVol(volSum * 100);
    const snap = Engine && Engine.snapshot && Engine.snapshot().stocks.find(s => s.code === cur.code);
    $('dTurn').textContent = snap && snap.turnover != null ? fmt(snap.turnover, 1) + '%' : '--';

    // 绘图
    const canvas = $('detailChart');
    MiniChart.draw(canvas, trend, { cursor: cursor >= 0 ? cursor : null });
  }

  function renderDepth(d) {
    const asks = $('depthAsks'), bids = $('depthBids'), st = $('depthStatus');
    if (!d) {
      st.textContent = '（暂不可用）';
      asks.innerHTML = bids.innerHTML = '<div class="depth-empty">盘口数据获取中或已收盘</div>';
      return;
    }
    st.textContent = '';
    // 卖5→卖1（显示从高到低）
    asks.innerHTML = d.ask.slice().reverse().map((x, i) =>
      '<div class="depth-row"><span class="dp-a">卖' + (5 - i) + '</span><span class="dp-a">' + fmt(x.p) + '</span><span class="dv">' + fmtVol(x.v * 100) + '</span></div>'
    ).join('');
    bids.innerHTML = d.bid.map((x, i) =>
      '<div class="depth-row"><span class="dp-b">买' + (i + 1) + '</span><span class="dp-b">' + fmt(x.p) + '</span><span class="dv">' + fmtVol(x.v * 100) + '</span></div>'
    ).join('');
  }

  function onTouch(e) {
    if (!trend) return;
    const t = e.touches && e.touches[0];
    if (!t) return;
    cursor = MiniChart.hit($('detailChart'), t.clientX);
    if (cursor < 0) return;
    drawChart();
    const p = trend.points[cursor];
    const base = trend.preClose || trend.points[0].price;
    const pct = base ? (p.price - base) / base * 100 : 0;
    $('chartCursor').textContent = p.time + '　价 ' + fmt(p.price) + '　' + sign(pct) + '%　均价 ' + fmt(p.avg)
      + '　分钟量 ' + fmtVol(p.vol * 100) + '手';
  }

  function openThs() {
    if (!cur) return;
    const bridge = window.AndroidBridge;
    if (bridge && bridge.openThs) {
      bridge.openThs(cur.code, cur.mkt, '');
    } else {
      // 网页版：打开同花顺个股行情页
      window.open('https://stockpage.10jqka.com.cn/' + cur.code + '/', '_blank');
    }
  }

  function startAuto() { stopAuto(); timer = setInterval(() => { if (isOpen()) refresh(); }, 15000); }
  function stopAuto() { if (timer) { clearInterval(timer); timer = null; } }

  /** v31：切换详情分时数据源（东财/同花顺/腾讯），持久化并立即重拉 */
  function setDetailSource(src) {
    if (['east', 'ths', 'tx'].indexOf(src) < 0) return;
    detailSource = src;
    try { localStorage.setItem('ygc_detail_src', src); } catch (e) {}
    renderDsrc();
    if (isOpen()) refresh();
  }
  function renderDsrc() {
    if (typeof document.querySelectorAll !== 'function') return;
    document.querySelectorAll('[data-dsrc]').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-dsrc') === detailSource);
    });
  }

  function bind() {
    $('detailClose').addEventListener('click', close);
    $('detailMask').addEventListener('click', e => { if (e.target === $('detailMask')) close(); });
    $('detailRefresh').addEventListener('click', refresh);
    document.querySelectorAll('[data-dsrc]').forEach(b => {
      b.addEventListener('click', () => setDetailSource(b.getAttribute('data-dsrc')));
    });
    renderDsrc();
    $('tdxOpen').addEventListener('click', openThs);
    const cv = $('detailChart');
    cv.addEventListener('touchstart', e => { e.preventDefault(); onTouch(e); }, { passive: false });
    cv.addEventListener('touchmove', e => { e.preventDefault(); onTouch(e); }, { passive: false });
    cv.addEventListener('mousedown', e => {
      cursor = MiniChart.hit(cv, e.clientX); if (cursor >= 0) { drawChart(); onTouch({ touches: [{ clientX: e.clientX }] }); }
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) close(); });
  }

  return { open, close, refresh, bind, isOpen, setDetailSource, getDetailSource: () => detailSource };
})();
