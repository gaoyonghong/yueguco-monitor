/* ============================================================
 * notify.js — 提醒层：系统通知 + 提示音 + 震动
 * 分级：critical 紧急 / warning 提醒 / system 系统信号
 * ============================================================ */
const Notify = (() => {

  let audioCtx = null;
  let soundOn = true;
  let vibrateOn = true;
  let notifyOn = true;
  let lastSound = 0;

  function init() {
    try {
      const cfg = JSON.parse(localStorage.getItem(CONFIG.storageKey) || '{}');
      soundOn = cfg.sound !== false;
      vibrateOn = cfg.vibrate !== false;
      notifyOn = cfg.notify !== false;
    } catch (e) {}
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }

  function setOption(k, v) {
    if (k === 'sound') soundOn = v;
    if (k === 'vibrate') vibrateOn = v;
    if (k === 'notify') notifyOn = v;
    try {
      const cfg = JSON.parse(localStorage.getItem(CONFIG.storageKey) || '{}');
      cfg[k] = v;
      localStorage.setItem(CONFIG.storageKey, JSON.stringify(cfg));
    } catch (e) {}
  }

  function getOptions() { return { sound: soundOn, vibrate: vibrateOn, notify: notifyOn }; }

  function beep(times, interval, freq) {
    if (!soundOn) return;
    const now = Date.now();
    if (now - lastSound < 800) return; // 防止短时间内密集轰炸
    lastSound = now;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      for (let i = 0; i < times; i++) {
        const t0 = audioCtx.currentTime + i * interval;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq || 880;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(0.22, t0 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
        osc.connect(gain); gain.connect(audioCtx.destination);
        osc.start(t0); osc.stop(t0 + 0.14);
      }
    } catch (e) {}
  }

  function vibrate(level) {
    if (!vibrateOn || !navigator.vibrate) return;
    try {
      if (level === 'critical') navigator.vibrate([200, 100, 200, 100, 300]);
      else if (level === 'warning') navigator.vibrate([120, 80, 120]);
      else navigator.vibrate(80);
    } catch (e) {}
  }

  const HAS_NATIVE = typeof window !== 'undefined' && window.AndroidBridge && window.AndroidBridge.notify;

  function send(alert) {
    if (levelSilent(alert.level) && !soundOn) return;
    if (alert.level === 'critical') { beep(3, 0.18, 1046); vibrate('critical'); }
    else if (alert.level === 'warning') { beep(2, 0.16, 880); vibrate('warning'); }
    else { beep(1, 0, 660); vibrate('system'); }

    if (!notifyOn) return;

    // 原生环境：走 Java 通知（更可靠，支持锁屏常驻 + 分级优先级）
    if (HAS_NATIVE) {
      try {
        const titles = { critical: '🔴 涨停预警', warning: '🟠 快速拉升', system: '🟡 系统信号' };
        const sign = v => (v > 0 ? '+' : '') + Number(v).toFixed(2);
        const body = alert.name + '(' + alert.code + ') ' + Number(alert.price).toFixed(2) + ' ' + sign(alert.chg) + '%\n'
          + '触发：' + alert.label + (alert.pos60 != null ? '\n60日分位 ' + alert.pos60 + '%' : '');
        window.AndroidBridge.notify(alert.level, titles[alert.level] + ' · ' + alert.name, body);
        if (window.AndroidBridge.vibrate) window.AndroidBridge.vibrate(alert.level);
      } catch (e) {}
      return;
    }

    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        const titles = {
          critical: '🔴 涨停预警', warning: '🟠 快速拉升', system: '🟡 系统信号'
        };
        const body = [
          alert.name + '(' + alert.code + ')  ' + alert.price.toFixed(2) + '  ' + (alert.chg > 0 ? '+' : '') + alert.chg.toFixed(2) + '%',
          '触发：' + alert.label,
          alert.pos60 != null ? '60日分位 ' + alert.pos60 + '%' : '',
          alert.tip || ''
        ].filter(Boolean).join('\n');
        const n = new Notification(titles[alert.level] + ' · ' + alert.name, {
          body, tag: alert.id, icon: './icon.svg', badge: './icon.svg',
          requireInteraction: alert.level === 'critical'
        });
        setTimeout(() => { try { n.close(); } catch (e) {} }, alert.level === 'critical' ? 20000 : 10000);
      } catch (e) {}
    }
  }

  function levelSilent() { return false; }

  function requestPermission() {
    if ('Notification' in window && Notification.permission === 'default') return Notification.requestPermission();
    return Promise.resolve(Notification.permission);
  }

  init();
  return { send, setOption, getOptions, requestPermission };
})();
