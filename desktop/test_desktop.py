# -*- coding: utf-8 -*-
"""Windows 桌面版本地服务与代理自检（不依赖 GUI/WebView2）"""
import os
import sys
import urllib.request
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import app as d

srv, port = d.start_server()
base = 'http://127.0.0.1:%d' % port
ok = fail = 0


def check(cond, msg):
    global ok, fail
    if cond:
        ok += 1
        print('  OK  ' + msg)
    else:
        fail += 1
        print('  FAIL ' + msg)


try:
    r = urllib.request.urlopen(base + '/__ping', timeout=5)
    check(r.status == 200 and ('v45' in r.read().decode('utf-8')), '本地服务与版本号 v45 就绪')
    r = urllib.request.urlopen(base + '/index.html', timeout=5)
    html = r.read().decode('utf-8')
    check('window.fetch' in html and '/proxy?url=' in html, 'index.html 注入跨域 fetch 代理')
    check('id="appVer">v45' in html, '页面带 v45 版本徽标')
    r = urllib.request.urlopen(base + '/api.js', timeout=5)
    check(r.status == 200 and len(r.read()) > 20000, '静态资源 api.js 可访问')
    r = urllib.request.urlopen(base + '/proxy?url=' + urllib.parse.quote('http://qt.gtimg.cn/q=sz002366', safe=''), timeout=10)
    body = r.read().decode('gb18030', 'ignore')
    check(r.status == 200 and 'v_sz002366' in body, '腾讯行情代理成功且 GBK 解码正确')
    r = urllib.request.urlopen(base + '/proxy?url=' + urllib.parse.quote('https://hq.sinajs.cn/list=sz002366', safe=''), timeout=10)
    check(r.status == 200 and 'hq_str_sz002366' in r.read().decode('gb18030', 'ignore'), '新浪行情代理成功')
    r = urllib.request.urlopen(base + '/proxy?url=' + urllib.parse.quote('https://d.10jqka.com.cn/v4/time/hs_002366/last.js', safe=''), timeout=10)
    check(r.status == 200 and len(r.read()) > 100, '同花顺分时代理成功')
    check(d.referer_for('https://hq.sinajs.cn/list=sz002366') == 'https://finance.sina.com.cn/', '新浪 Referer 正确')
    check(d.referer_for('http://qt.gtimg.cn/q=sz002366') == 'https://gu.qq.com/', '腾讯 Referer 正确')
    check(d.charset_for('http://qt.gtimg.cn/q=sz002366') == 'gb18030', '腾讯 GBK 编码识别正确')
finally:
    srv.shutdown()
    srv.server_close()

print('PASS=%d FAIL=%d' % (ok, fail))
sys.exit(1 if fail else 0)
