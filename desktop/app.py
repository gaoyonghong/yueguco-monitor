# -*- coding: utf-8 -*-
"""
月股池监控 · Windows 桌面版 (v45)
把现有 H5 前端（app/ 目录）以 pywebview(Edge WebView2) 承载，
并在本机 127.0.0.1 起一个静态 + 行情代理服务：
  - 固定端口保证 localStorage（阈值/预警历史/记录）跨启动持久化
  - /proxy?url=... 由 Python 转发跨域行情请求，绕开 WebView2 的 CORS 限制
  - 与 Android 版共用同一套前端代码、同一套版本号
"""
import os
import re
import sys
import time
import threading
import urllib.parse
import urllib.request
import urllib.error
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

import webview

BASE_DIR = getattr(sys, '_MEIPASS', None) or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB_DIR = os.path.join(BASE_DIR, 'app')
CONFIG_JS = os.path.join(WEB_DIR, 'config.js')

UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 YGCMonitor/1.0'


def app_version():
    try:
        s = open(CONFIG_JS, encoding='utf-8').read()
        m = re.search(r"const APP_VERSION\s*=\s*'([^']+)'", s)
        if m:
            return m.group(1)
    except Exception:
        pass
    return 'v45'


def referer_for(url):
    host = urllib.parse.urlparse(url).netloc.lower()
    if 'qt.gtimg.cn' in host or 'ifzq.gtimg.cn' in host:
        return 'https://gu.qq.com/'
    if 'sinajs.cn' in host:
        return 'https://finance.sina.com.cn/'
    if '10jqka.com.cn' in host:
        return 'https://stockpage.10jqka.com.cn/'
    if 'eastmoney.com' in host:
        return 'https://quote.eastmoney.com/'
    if 'longhuvip.com' in host:
        return 'https://www.longhuvip.com/'
    return url


def charset_for(url):
    host = urllib.parse.urlparse(url).netloc.lower()
    if 'qt.gtimg.cn' in host or 'sinajs.cn' in host:
        return 'gb18030'
    return 'utf-8'


# 注入到 index.html 最前面：仅把跨域请求改走本地 /proxy，前端代码零改动
INJECT_JS = """<script>
(function(){
  var origin = location.origin;
  var rawFetch = window.fetch.bind(window);
  window.fetch = function(input, init){
    var u = typeof input === 'string' ? input : (input && input.url) || '';
    if (/^https?:\\/\\//i.test(u) && u.indexOf(origin) !== 0) {
      var proxied = origin + '/proxy?url=' + encodeURIComponent(u);
      return rawFetch(proxied, init || {});
    }
    return rawFetch(input, init);
  };
})();
</script>"""


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass  # 静默 HTTP 日志，避免污染控制台

    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-store')

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == '/proxy':
            return self.proxy(urllib.parse.parse_qs(parsed.query).get('url', [''])[0])
        if parsed.path == '/__ping':
            body = ('ok ' + app_version()).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self._cors()
            self.end_headers()
            self.wfile.write(body)
            return

        # 静态文件：禁止路径穿越
        rel = urllib.parse.unquote(parsed.path).lstrip('/') or 'index.html'
        full = os.path.abspath(os.path.join(WEB_DIR, rel))
        if not full.startswith(os.path.abspath(WEB_DIR) + os.sep):
            self.send_error(403)
            return
        if not os.path.isfile(full):
            self.send_error(404)
            return
        ctype = self.guess_type(full)
        if ctype.startswith('text/') or ctype in ('application/javascript', 'application/json'):
            ctype += '; charset=utf-8'
        data = open(full, 'rb').read()
        if os.path.basename(full) == 'index.html':
            text = data.decode('utf-8', 'ignore')
            data = text.replace('<head>', '<head>\n' + INJECT_JS, 1).encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        self._cors()
        self.end_headers()
        self.wfile.write(data)

    def proxy(self, url):
        if not url or not re.match(r'^https?://', url, re.I):
            self.send_error(400, 'bad url')
            return
        try:
            req = urllib.request.Request(url, headers={
                'User-Agent': UA,
                'Referer': referer_for(url),
                'Accept': '*/*',
                'Accept-Language': 'zh-CN,zh;q=0.9',
            })
            with urllib.request.urlopen(req, timeout=8) as resp:
                body = resp.read()
                ctype = resp.headers.get('Content-Type') or 'text/plain; charset=' + charset_for(url)
                if 'charset' not in ctype.lower():
                    ctype += '; charset=' + charset_for(url)
                self.send_response(200)
                self.send_header('Content-Type', ctype)
                self.send_header('Content-Length', str(len(body)))
                self._cors()
                self.end_headers()
                self.wfile.write(body)
        except urllib.error.HTTPError as e:
            msg = ('upstream http %d' % e.code).encode('utf-8')
            self.send_response(502)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(msg)))
            self._cors()
            self.end_headers()
            self.wfile.write(msg)
        except Exception as e:
            msg = ('proxy error: %s' % e).encode('utf-8')
            self.send_response(502)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(msg)))
            self._cors()
            self.end_headers()
            self.wfile.write(msg)


def start_server():
    # 固定端口优先，确保 localStorage 持久化；被占用则顺延
    for port in range(18765, 18781):
        try:
            srv = ThreadingHTTPServer(('127.0.0.1', port), Handler)
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            return srv, port
        except OSError:
            continue
    raise RuntimeError('无法绑定本地端口 18765-18780')


def main():
    ver = app_version()
    srv, port = start_server()
    url = 'http://127.0.0.1:%d/index.html' % port
    print('月股池监控 %s | %s' % (ver, url), flush=True)
    try:
        webview.create_window(
            '月股池监控 ' + ver,
            url=url,
            width=480,
            height=880,
            min_size=(420, 640),
            resizable=True,
            background_color='#0d1117',
        )
        webview.start()
    finally:
        try:
            srv.shutdown()
            srv.server_close()
        except Exception:
            pass


if __name__ == '__main__':
    main()
