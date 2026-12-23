# -*- coding: utf-8 -*-
"""打包 Windows 单文件 Exe：月股池监控APP_vXX.exe"""
import os
import re
import sys
import shutil
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DESKTOP = os.path.join(ROOT, 'desktop')
APP_DIR = os.path.join(ROOT, 'app')

s = open(os.path.join(APP_DIR, 'config.js'), encoding='utf-8').read()
ver = re.search(r"const APP_VERSION\s*=\s*'([^']+)'", s).group(1)
name = '月股池监控APP_' + ver

cmd = [
    sys.executable, '-m', 'PyInstaller',
    '--noconfirm', '--clean', '--onefile', '--windowed',
    '--name', name,
    '--hidden-import', 'webview.platforms.edgechromium',
    '--hidden-import', 'webview.platforms.win32',
    '--add-data', APP_DIR + os.pathsep + 'app',
    '--distpath', ROOT,
    '--workpath', os.path.join(DESKTOP, 'build'),
    '--specpath', DESKTOP,
    os.path.join(DESKTOP, 'app.py'),
]
print('打包:', name, flush=True)
r = subprocess.run(cmd, cwd=DESKTOP)
if r.returncode != 0:
    sys.exit('PyInstaller 失败: %d' % r.returncode)
exe = os.path.join(ROOT, name + '.exe')
print('完成:', exe, os.path.getsize(exe), 'bytes', flush=True)
