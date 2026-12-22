/* 通达信本地二进制行情读取器（纯 Node，零依赖）
 * vipdoc/{sh,sz}/minline/*.lc1  —— 1分钟分时线（实为1分钟OHLC），32字节/条
 * vipdoc/{sh,sz}/fzline/*.lc5   —— 5分钟分时图，32字节/条
 * vipdoc/{sh,sz}/lday/*.day     —— 日线，32字节/条
 *
 * 分钟线结构 <HHfffffII:
 *   date=(year-2004)*2048+month*100+day, time=自0点起分钟数,
 *   open,high,low,close(float32), amount(元/分钟), vol(分钟量), reserved
 * 日线结构 <IIIIIfII:
 *   date=YYYYMMDD, open/high/low/close(分), amount(元), vol(股), reserved
 */
const fs = require('fs'), path = require('path');
const TDX = 'D:/new_tdx/vipdoc';

function decodeDate(v) {
  const y = 2004 + Math.floor(v / 2048);
  const r = v % 2048;
  const m = Math.floor(r / 100), d = r % 100;
  return y * 10000 + m * 100 + d;
}
function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function day8(v) { return String(decodeDate(v)); }
function minuteStr(min) { return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60); }
function mktOf(code) { return /^(6|9)/.test(code) ? 'sh' : 'sz'; }
function normMkt(code, mkt) {
  if (mkt === '1' || mkt === 1) return 'sh';
  if (mkt === '0' || mkt === 0) return 'sz';
  return mkt || mktOf(code);
}
function r2(v) { return Math.round(v * 100) / 100; }

function readDay(code, mkt) {
  mkt = normMkt(code, mkt);
  const p = path.join(TDX, mkt, 'lday', mkt + code + '.day');
  if (!fs.existsSync(p)) return [];
  const buf = fs.readFileSync(p);
  const n = Math.floor(buf.length / 32);
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = i * 32;
    const date = buf.readUInt32LE(o);
    const open = buf.readUInt32LE(o + 4) / 100;
    const high = buf.readUInt32LE(o + 8) / 100;
    const low = buf.readUInt32LE(o + 12) / 100;
    const close = buf.readUInt32LE(o + 16) / 100;
    const amount = buf.readFloatLE(o + 20);
    const vol = buf.readUInt32LE(o + 24);
    if (date >= 20040101 && close > 0) out.push({ date, open, high, low, close, amount, vol });
  }
  return out;
}

/** 读取分钟线，按交易日分组；cumVol/cumAmt 为当日累计（数据源原生为每分钟增量） */
function readMin(code, mkt, kind) {
  mkt = normMkt(code, mkt);
  const dir = kind === '5' ? 'fzline' : 'minline';
  const ext = kind === '5' ? '.lc5' : '.lc1';
  const p = path.join(TDX, mkt, dir, mkt + code + ext);
  if (!fs.existsSync(p)) return {};
  const buf = fs.readFileSync(p);
  const n = Math.floor(buf.length / 32);
  const byDay = {};
  for (let i = 0; i < n; i++) {
    const o = i * 32;
    const d = day8(buf.readUInt16LE(o));
    const min = buf.readUInt16LE(o + 2);
    if (min < 570 || min > 900) continue;   // 只保留 09:30~11:30 / 13:00~15:00
    const open = r2(buf.readFloatLE(o + 4));
    const high = r2(buf.readFloatLE(o + 8));
    const low = r2(buf.readFloatLE(o + 12));
    const close = r2(buf.readFloatLE(o + 16));
    const amt = buf.readFloatLE(o + 20);
    const vol = buf.readUInt32LE(o + 24);
    if (close <= 0) continue;
    let arr = byDay[d];
    if (!arr) arr = byDay[d] = [];
    const prevVol = arr.length ? arr[arr.length - 1].cumVol : 0;
    const prevAmt = arr.length ? arr[arr.length - 1].cumAmt : 0;
    arr.push({
      min, time: minuteStr(min), price: close,
      open, high, low, close, vol, amt,
      cumVol: prevVol + vol, cumAmt: prevAmt + amt
    });
  }
  return byDay;
}

module.exports = { TDX, decodeDate, day8, minuteStr, mktOf, readDay, readMin };
