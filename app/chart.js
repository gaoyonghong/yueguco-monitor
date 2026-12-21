/* ============================================================
 * chart.js — 分时走势图（纯Canvas，A股红涨绿跌）
 * 价格线 + 均价线 + 昨收基准 + 成交量 + 触摸十字光标
 * ============================================================ */
const MiniChart = (() => {

  const UP = '#f85149', DOWN = '#2ecc71', FLAT = '#c9d1d9';
  const AVG = '#e3b341', GRID = '#252c37', TXT = '#7d8590', BG = '#0d1117';
  // A股分时固定240分钟：09:30-11:30(120) + 13:00-15:00(120)
  const TOTAL = 240;

  function slot(time) {
    if (!time) return 0;
    const p = time.split(':');
    if (p.length < 2) return 0;
    let h = parseInt(p[0], 10), m = parseInt(p[1], 10);
    let min = h * 60 + m;
    if (min <= 570) return 0;                    // <=09:30
    if (min <= 690) return min - 570;            // 09:30-11:30 -> 0-120
    if (min < 780) return 120;                   // 午休
    return Math.min(240, 120 + (min - 780));     // 13:00-15:00 -> 120-240
  }

  /**
   * draw(canvas, trend, opts)
   * trend: {points:[{time,price,avg,vol,amt}], preClose, decimal, name}
   */
  function draw(canvas, trend, opts) {
    opts = opts || {};
    if (!canvas || !trend || !trend.points || !trend.points.length) return;
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth || canvas.width;
    const H = canvas.clientHeight || canvas.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);

    const pts = trend.points;
    const base = trend.preClose || pts[0].price;
    const dec = trend.decimal || 2;
    const upLimitPct = opts.limitPct || 10;

    // 布局：价格区 68%，成交量区 22%，底部时间轴 10%
    const padL = 4, padR = 46, padT = 8;
    const plotW = W - padL - padR;
    const priceH = Math.round(H * 0.66);
    const volTop = padT + priceH + 12;
    const volH = Math.round(H * 0.20);
    const priceBottom = padT + priceH;

    // 价格范围：以昨收为中心对称，取涨跌幅绝对值最大者
    let maxAbs = 0.01;
    pts.forEach(p => { maxAbs = Math.max(maxAbs, Math.abs(p.price - base) / base); });
    let halfRange = Math.max(maxAbs, 0.02) * 1.08;
    const hi = base * (1 + halfRange), lo = base * (1 - halfRange);
    const yOf = price => priceBottom - (price - lo) / (hi - lo) * priceH;
    const xOf = i => padL + (slot(pts[i].time) / TOTAL) * plotW;

    // 网格 + 左侧价格刻度 + 右侧涨跌幅刻度
    ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textBaseline = 'middle';
    const rows = 4;
    for (let r = 0; r <= rows; r++) {
      const y = padT + priceH * r / rows;
      ctx.strokeStyle = GRID; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
      const pv = hi - (hi - lo) * r / rows;
      const pct = (pv - base) / base * 100;
      const col = pct > 0.005 ? UP : (pct < -0.005 ? DOWN : TXT);
      ctx.fillStyle = col; ctx.textAlign = 'left';
      ctx.fillText(pv.toFixed(dec), padL + plotW + 4, y);
      ctx.textAlign = 'right';
      ctx.fillText((pct > 0 ? '+' : '') + pct.toFixed(2) + '%', padL - 2, y);
      // 成交量区网格
      const vy = volTop + volH * r / rows;
      ctx.strokeStyle = GRID;
      ctx.beginPath(); ctx.moveTo(padL, vy); ctx.lineTo(padL + plotW, vy); ctx.stroke();
    }
    // 竖直网格 09:30 10:30 11:30/13:00 14:00 15:00
    [0, 60, 120, 180, 240].forEach(s => {
      const x = padL + s / TOTAL * plotW;
      ctx.strokeStyle = GRID;
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, volTop + volH); ctx.stroke();
    });

    // 昨收基准虚线
    const yBase = yOf(base);
    ctx.strokeStyle = '#57606a'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, yBase); ctx.lineTo(padL + plotW, yBase); ctx.stroke();
    ctx.setLineDash([]);

    // 价格面积渐变
    const firstY = yOf(pts[0].price);
    const lastPrice = pts[pts.length - 1].price;
    const lineCol = lastPrice > base ? UP : (lastPrice < base ? DOWN : FLAT);
    const grad = ctx.createLinearGradient(0, padT, 0, priceBottom);
    grad.addColorStop(0, 'rgba(248,81,73,0.16)');
    grad.addColorStop(1, 'rgba(248,81,73,0)');
    ctx.beginPath();
    ctx.moveTo(xOf(0), priceBottom);
    pts.forEach((p, i) => ctx.lineTo(xOf(i), yOf(p.price)));
    ctx.lineTo(xOf(pts.length - 1), priceBottom);
    ctx.closePath(); ctx.fillStyle = grad; ctx.fill();

    // 价格线
    ctx.beginPath();
    pts.forEach((p, i) => { const x = xOf(i), y = yOf(p.price); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.strokeStyle = lineCol; ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; ctx.stroke();

    // 均价线
    ctx.beginPath();
    pts.forEach((p, i) => { const x = xOf(i), y = yOf(p.avg); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.strokeStyle = AVG; ctx.lineWidth = 1; ctx.stroke();

    // 成交量柱（相对前一分涨跌着色）
    let maxVol = 0;
    pts.forEach(p => maxVol = Math.max(maxVol, p.vol));
    maxVol = maxVol || 1;
    pts.forEach((p, i) => {
      const x = xOf(i);
      const h = (p.vol / maxVol) * volH;
      const prev = i ? pts[i - 1].price : p.price;
      ctx.fillStyle = p.price >= prev ? UP : DOWN;
      ctx.globalAlpha = 0.75;
      ctx.fillRect(x - 0.7, volTop + volH - h, Math.max(1.4, plotW / TOTAL * 0.9), h);
    });
    ctx.globalAlpha = 1;

    // 时间轴标签
    ctx.fillStyle = TXT; ctx.font = '10px ui-monospace,Menlo,monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    [['09:30', 0], ['10:30', 60], ['11:30/13:00', 120], ['14:00', 180], ['15:00', 240]].forEach(([label, s]) => {
      const x = padL + s / TOTAL * plotW;
      ctx.fillText(label, x, volTop + volH + 4);
    });

    // 最新价标签（右侧色块）
    const yLast = yOf(lastPrice);
    const lastPct = (lastPrice - base) / base * 100;
    ctx.fillStyle = lineCol;
    ctx.fillRect(padL + plotW + 2, yLast - 8, padR - 4, 16);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px ui-monospace,monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(lastPrice.toFixed(dec), padL + plotW + 2 + (padR - 4) / 2, yLast);

    // 十字光标
    if (opts.cursor != null && opts.cursor >= 0 && opts.cursor < pts.length) {
      const i = opts.cursor, p = pts[i], x = xOf(i), y = yOf(p.price);
      ctx.strokeStyle = '#8b949e'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, volTop + volH); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
      ctx.setLineDash([]);
      // 光标点
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
      // 时间气泡
      ctx.fillStyle = '#30363d';
      const tw = 52;
      ctx.fillRect(Math.min(padL + plotW - tw, Math.max(padL, x - tw / 2)), volTop + volH + 2, tw, 14);
      ctx.fillStyle = '#fff'; ctx.font = '10px ui-monospace,monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(p.time, Math.min(padL + plotW - tw / 2, Math.max(padL + tw / 2, x)), volTop + volH + 9);
    }

    // 存储命中测试所需信息
    canvas._chart = { pts, padL, plotW, xOf, yOf, base, dec };
    return canvas._chart;
  }

  /** 根据触摸x坐标返回最近的分钟索引 */
  function hit(canvas, clientX) {
    const c = canvas._chart;
    if (!c) return -1;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    let best = 0, bestD = 1e9;
    for (let i = 0; i < c.pts.length; i++) {
      const d = Math.abs(c.xOf(i) - x);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  return { draw, hit, slot };
})();
