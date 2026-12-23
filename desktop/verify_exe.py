# -*- coding: utf-8 -*-
"""启动打包后的 Exe，验证内嵌前端资源与本地代理服务正常"""
import os
import sys
import time
import subprocess
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXE = os.path.join(ROOT, '月股池监控APP_v45.exe')
BASE = 'http://127.0.0.1:18765'

p = subprocess.Popen([EXE], cwd=ROOT)
try:
    for _ in range(40):
        try:
            r = urllib.request.urlopen(BASE + '/__ping', timeout=1)
            if r.status == 200:
                break
        except Exception:
            time.sleep(0.25)
    else:
        raise RuntimeError('Exe 本地服务未启动')

    ping = urllib.request.urlopen(BASE + '/__ping', timeout=3).read().decode('utf-8')
    html = urllib.request.urlopen(BASE + '/index.html', timeout=3).read().decode('utf-8')
    api = urllib.request.urlopen(BASE + '/api.js', timeout=3).read()
    print('PING:', ping)
    print('HTML:', len(html), 'bytes | 版本徽标:', 'id="appVer">v45' in html, '| 代理注入:', '/proxy?url=' in html)
    print('API.JS:', len(api), 'bytes')
    assert 'v45' in ping and 'id="appVer">v45' in html and '/proxy?url=' in html and len(api) > 20000
    time.sleep(2)
    assert p.poll() is None, 'Exe 启动后异常退出'
    print('EXE 验证通过（窗口进程存活）')
finally:
    p.terminate()
    try:
        p.wait(timeout=5)
    except Exception:
        p.kill()
