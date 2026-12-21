/* ============================================================
 * logger.js — 预警日志（持久化）
 * 记录所有预警触发 + 系统事件，支持筛选/清空/导出
 * ============================================================ */
const LOG = (() => {

  const KEY = 'ygc_alert_log_v1';
  const MAX = 500;
  let logs = [];

  function load() {
    try {
      logs = JSON.parse(localStorage.getItem(KEY) || '[]');
      if (!Array.isArray(logs)) logs = [];
    } catch (e) { logs = []; }
  }

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(logs.slice(0, MAX))); }
    catch (e) {
      // 存储超限：丢弃最旧的一半
      logs = logs.slice(0, Math.floor(logs.length / 2));
      try { localStorage.setItem(KEY, JSON.stringify(logs)); } catch (e2) {}
    }
  }

  function add(entry) {
    const now = Date.now();
    logs.unshift({
      id: 'L' + now + '_' + Math.floor(Math.random() * 1000),
      ts: now,
      time: new Date(now).toLocaleString('zh-CN', { hour12: false }),
      type: entry.type || 'system',
      message: entry.message || '',
      extra: entry.extra || null
    });
    if (logs.length > MAX) logs.length = MAX;
    persist();
    emit();
  }

  function get(filter) {
    if (!filter || filter === 'all') return logs;
    if (filter === 'alert') return logs.filter(l => l.type === 'alert');
    if (filter === 'system') return logs.filter(l => l.type === 'system');
    // 按预警级别
    return logs.filter(l => l.extra && l.extra.level === filter);
  }

  function stats() {
    const today = new Date().toDateString();
    let todayCount = 0, alertCount = 0;
    logs.forEach(l => {
      if (new Date(l.ts).toDateString() === today) todayCount++;
      if (l.type === 'alert') alertCount++;
    });
    return { total: logs.length, today: todayCount, alerts: alertCount };
  }

  function clear() { logs = []; persist(); emit(); }

  function exportText() {
    return logs.map(l => {
      let s = '[' + l.time + '] [' + l.type.toUpperCase() + '] ' + l.message;
      if (l.extra) {
        const e = l.extra;
        const bits = [];
        if (e.level) bits.push('级别=' + e.level);
        if (e.price != null) bits.push('价=' + e.price);
        if (e.chg != null) bits.push('涨幅=' + e.chg + '%');
        if (e.pos60 != null) bits.push('分位=' + e.pos60 + '%');
        if (e.bias != null) bits.push('乖离=' + e.bias + '%');
        if (e.rise) bits.push('3分=' + e.rise.r3 + '% 5分=' + e.rise.r5 + '% 量能=' + e.rise.volBoost);
        if (e.reason) bits.push('提示=' + e.reason);
        if (bits.length) s += ' | ' + bits.join(' ');
      }
      return s;
    }).join('\n');
  }

  const callbacks = [];
  function onChange(cb) { callbacks.push(cb); }
  function emit() { callbacks.forEach(f => { try { f(); } catch (e) {} }); }

  load();
  return { add, get, stats, clear, exportText, onChange };
})();
