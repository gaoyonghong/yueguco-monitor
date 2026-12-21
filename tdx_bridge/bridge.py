# -*- coding: utf-8 -*-
"""
bridge.py —— 通达信条件预警 txt → 中转服务
============================================================
作用：
  1. 轮询通达信「条件预警」输出的 txt（每个公式一个文件）
  2. GBK 容错解码，解析「代码|名称|时间|价格」，清洗特殊字符
  3. 按 (代码+信号类型) 冷却窗口去重，避免重复预警
  4. 落盘 signals.json，并起一个 HTTP 服务供手机 APP 局域网拉取

用法：
  python bridge.py --config config.json
  python bridge.py                       # 用同目录默认 config.json

HTTP 接口：
  GET /signals   → 最近信号 JSON（含 seq，APP 只处理 seq 更大的）
  GET /pool?block=YGC → 通达信自定义板块成分股（股池同步，支持删减）
  GET /blocks    → 全部自定义板块列表（key/名称/数量）
  GET /health    → 存活探针
  GET /          → 说明页

手机访问：http://<PC局域网IP>:8765/signals
============================================================
技术研究用途，不构成投资建议；市场有风险，投资需谨慎。
"""
import os
import re
import sys
import json
import time
import argparse
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE = os.path.dirname(os.path.abspath(__file__))

DEFAULT_CONFIG = {
    "port": 8765,
    "cooldown_sec": 300,          # 同代码同类型信号冷却秒数（对应精灵"5分钟不重复"）
    "keep_max": 300,              # 保留最近信号条数
    "poll_interval": 1.0,         # 文件轮询间隔秒
    "tdx_block_dir": r"D:/new_tdx/T0002/blocknew",  # 通达信自定义板块目录（股池同步用）
    "block_names": {              # 板块 key -> 中文名（blk 文件不含名称）
        "YGC": "月股池", "zxg": "自选股", "PCB": "PCB", "GMK": "光模块",
        "BDT": "半导体", "JQR": "机器人", "WLAI": "人工智能", "WLLT": "算力",
        "2026N": "2026N", "3YZTGZ": "三月涨停股", "BDTSB": "半导体设备",
        "BKJDLT": "可控核聚变", "BLJB": "连续涨停", "DPRD": "低PE", "DY": "短剧",
        "GCBKHW": "光伏设备", "LK": "锂矿", "YLHX": "医药",
    },
    "files": [
        {"path": r"D:/new_tdx/signals_rise.txt", "type": "rise", "label": "加速拉升"},
        {"path": r"D:/new_tdx/signals_near.txt", "type": "near_limit", "label": "临近封板"},
        {"path": r"D:/new_tdx/signals_seal.txt", "type": "seal_limit", "label": "触及封板"}
    ]
}

# 全局状态
STATE = {
    "seq": 0,
    "signals": [],
    "last_seen": {},     # key = code|type  -> 时间戳
    "file_pos": {},      # 文件读取偏移
    "started": time.time(),
    "errors": []
}
LOCK = threading.Lock()
CONFIG = DEFAULT_CONFIG


def log(msg):
    print("[%s] %s" % (time.strftime("%H:%M:%S"), msg), flush=True)


def load_config(path):
    global CONFIG
    if path and os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                CONFIG = json.load(f)
            log("配置已加载: " + path)
        except Exception as e:
            log("配置读取失败，用默认: " + str(e))
            CONFIG = DEFAULT_CONFIG
    else:
        CONFIG = DEFAULT_CONFIG
        log("使用默认配置（未找到 config.json）")


def decode_line(raw):
    """GBK/UTF-8 容错解码，清洗掉 BOM、null、不可见字符"""
    if isinstance(raw, bytes):
        for enc in ("gbk", "utf-8", "gb18030"):
            try:
                s = raw.decode(enc)
                break
            except Exception:
                continue
        else:
            s = raw.decode("utf-8", errors="ignore")
    else:
        s = raw
    s = s.replace("\ufeff", "").replace("\x00", "")
    s = re.sub(r"[\x01-\x08\x0b\x0c\x0e-\x1f]", "", s)
    return s.strip()


CODE_RE = re.compile(r"(\d{6})")


def parse_line(text, ftype, label):
    """
    通达信预警 txt 无统一格式，常见为：代码|名称|时间|价格
    这里用「抓第一个6位代码 + 抓时间 + 抓价格」的容错方式，不写死列序。
    """
    s = decode_line(text)
    if not s or len(s) < 6:
        return None
    m = CODE_RE.search(s)
    if not m:
        return None
    code = m.group(1)
    # 先剥离代码，避免6位代码被误当成时间(HHMMSS)
    rest = s[:m.start()] + " " + s[m.end():]
    # 时间：优先 HH:MM:SS，其次独立的6位 HHMMSS（约束时分秒合法范围）
    tm = ""
    mt = re.search(r"(?<!\d)(\d{1,2}):(\d{2}):(\d{2})(?!\d)", rest)
    if mt:
        tm = "%02d%s%s" % (int(mt.group(1)), mt.group(2), mt.group(3))
    else:
        mt = re.search(r"(?<!\d)([01]\d|2[0-3])([0-5]\d)([0-5]\d)(?!\d)", rest)
        if mt:
            tm = mt.group(1) + mt.group(2) + mt.group(3)
    # 价格：抓 2~4 位小数
    price = ""
    mp = re.search(r"(\d{1,4}\.\d{2,4})", rest)
    if mp:
        price = mp.group(1)
    # 名称：去掉代码、时间、价格、分隔符后剩余的可读中文/字母
    name = ""
    parts = re.split(r"[|｜,\s\t]+", s)
    for p in parts:
        if CODE_RE.fullmatch(p):
            continue
        if re.fullmatch(r"[\d:.\-+]+", p):
            continue
        if re.search(r"[\u4e00-\u9fa5A-Za-z]", p):
            name = p[:12]
            break
    return {
        "code": code,
        "name": name,
        "time": tm,
        "price": price,
        "type": ftype,
        "label": label
    }


def read_new_lines(path, ftype, label):
    """增量读取新增行，返回解析后的信号列表"""
    out = []
    if not path or not os.path.exists(path):
        return out
    try:
        size = os.path.getsize(path)
        pos = STATE["file_pos"].get(path, 0)
        if pos > size:            # 文件被清空/重写（如开盘前清空）
            pos = 0
        with open(path, "rb") as f:
            f.seek(pos)
            data = f.read()
            STATE["file_pos"][path] = f.tell()
        for raw in data.splitlines():
            sig = parse_line(raw, ftype, label)
            if sig:
                out.append(sig)
    except Exception as e:
        STATE["errors"].append("%s: %s" % (os.path.basename(path), str(e)))
        STATE["errors"] = STATE["errors"][-20:]
    return out


def ingest(sig):
    """冷却去重 + 写入状态"""
    now = time.time()
    key = sig["code"] + "|" + sig["type"]
    with LOCK:
        last = STATE["last_seen"].get(key, 0)
        if now - last < CONFIG["cooldown_sec"]:
            return False
        STATE["last_seen"][key] = now
        STATE["seq"] += 1
        sig["seq"] = STATE["seq"]
        sig["ts"] = int(now)
        STATE["signals"].append(sig)
        maxn = CONFIG["keep_max"]
        if len(STATE["signals"]) > maxn:
            STATE["signals"] = STATE["signals"][-maxn:]
        return True


def poll_loop():
    log("开始轮询 %d 个信号文件…" % len(CONFIG["files"]))
    while True:
        try:
            for item in CONFIG["files"]:
                sigs = read_new_lines(item.get("path"), item.get("type", "raw"), item.get("label", ""))
                for s in sigs:
                    if ingest(s):
                        log("新信号 #%d %s %s %s %s" % (
                            s["seq"], s["label"], s["code"], s["name"], s["time"]))
                        persist()
        except Exception as e:
            log("轮询异常: " + str(e))
        time.sleep(CONFIG["poll_interval"])


def persist():
    """落盘 signals.json，便于 APP 或外部程序直接读文件"""
    try:
        with LOCK:
            payload = {
                "seq": STATE["seq"],
                "updated": time.strftime("%Y-%m-%d %H:%M:%S"),
                "signals": STATE["signals"][-100:]
            }
        with open(os.path.join(BASE, "signals.json"), "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=1)
    except Exception as e:
        log("落盘失败: " + str(e))


def read_block(key):
    """读取通达信自定义板块成分（7位：市场位+6位代码），返回 [{code,mkt,secid}]"""
    d = CONFIG.get("tdx_block_dir", r"D:/new_tdx/T0002/blocknew")
    path = os.path.join(d, os.path.basename(key) + ".blk")
    out, seen = [], set()
    if not os.path.exists(path):
        return None
    try:
        content = open(path, "rb").read().decode("gbk", "ignore")
        for m in re.finditer(r"(\d{7})", content):
            v = m.group(1)
            mkt = "1" if v[0] == "1" else "0"
            code = v[1:]
            if code.startswith(("0", "3", "6", "8", "4")) and code not in seen:
                seen.add(code)
                out.append({"code": code, "mkt": mkt, "secid": mkt + "." + code})
    except Exception as e:
        STATE["errors"].append("read_block %s: %s" % (key, str(e)))
        STATE["errors"] = STATE["errors"][-20:]
        return None
    return out


def list_blocks():
    """列出全部自定义板块（key/名称/成分数量）"""
    d = CONFIG.get("tdx_block_dir", r"D:/new_tdx/T0002/blocknew")
    names = CONFIG.get("block_names", {})
    out = []
    try:
        for fn in os.listdir(d):
            if not fn.lower().endswith(".blk"):
                continue
            key = os.path.splitext(fn)[0]
            if key == "tjg":
                continue
            stocks = read_block(key) or []
            if not stocks:
                continue
            out.append({"key": key, "name": names.get(key, key), "count": len(stocks)})
        out.sort(key=lambda x: -x["count"])
    except Exception as e:
        STATE["errors"].append("list_blocks: " + str(e))
        STATE["errors"] = STATE["errors"][-20:]
    return out


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        data = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/health":
            self._send(200, json.dumps({"ok": True, "uptime": int(time.time() - STATE["started"])}))
        elif path == "/signals":
            with LOCK:
                payload = {
                    "seq": STATE["seq"],
                    "updated": time.strftime("%Y-%m-%d %H:%M:%S"),
                    "signals": STATE["signals"][-100:]
                }
            self._send(200, json.dumps(payload, ensure_ascii=False))
        elif path == "/pool":
            from urllib.parse import urlparse, parse_qs
            qs = parse_qs(urlparse(self.path).query)
            key = (qs.get("block") or ["YGC"])[0]
            stocks = read_block(key)
            if stocks is None:
                self._send(404, json.dumps({"error": "block not found: " + key}, ensure_ascii=False))
            else:
                names = CONFIG.get("block_names", {})
                self._send(200, json.dumps({
                    "block": key, "name": names.get(key, key), "count": len(stocks),
                    "stocks": stocks, "updated": time.strftime("%Y-%m-%d %H:%M:%S")
                }, ensure_ascii=False))
        elif path == "/blocks":
            self._send(200, json.dumps({"blocks": list_blocks(), "updated": time.strftime("%Y-%m-%d %H:%M:%S")}, ensure_ascii=False))
        elif path == "/":
            self._send(200,
                "tdx_bridge running. GET /signals , GET /health",
                "text/plain; charset=utf-8")
        else:
            self._send(404, json.dumps({"error": "not found"}))

    def log_message(self, *args):
        pass


def main():
    ap = argparse.ArgumentParser(description="通达信条件预警信号中转服务")
    ap.add_argument("--config", default=os.path.join(BASE, "config.json"), help="配置文件路径")
    args = ap.parse_args()
    load_config(args.config)
    persist()
    t = threading.Thread(target=poll_loop, daemon=True)
    t.start()
    port = CONFIG["port"]
    srv = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    log("HTTP 服务已启动: http://0.0.0.0:%d/signals" % port)
    log("手机用同局域网访问: http://<本机IP>:%d/signals" % port)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        log("已停止")
        srv.shutdown()


if __name__ == "__main__":
    main()
