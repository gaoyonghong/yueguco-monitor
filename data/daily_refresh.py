# -*- coding: utf-8 -*-
"""
每日自动刷新：首板进二板连板预测
================================
用途：检测【网络日线】是否出现新交易日；若有，自动重跑整条研究链路，
      更新 APP 数据 / 研究报告 / 缓存版本，重新编译并签名 APK。
      不再依赖通达信本地日线手动下载——网络源（腾讯主/新浪备）全自动。

触发条件（满足全部才真正刷新）：
  1) 网络指数(daily_network.json 的 000001)最新交易日 > lian2_final.json 的 meta.last_date
  2) 该新交易日至少产生 1 笔首板（含 pending 预测）

链路：
  fetch_daily_network.py         →  网络日线（腾讯主/新浪备，自动择优，含最新交易日）
  fetch_5m_onemonth.py --force  →  5分钟分时（新浪，补最新交易日）
  build_lian2_dataset.py        →  lian2_dataset.json
  build_lian2_score.py          →  lian2_dataset_scored.json
  enrich_lian2_intraday.py      →  lian2_dataset_enriched.json
  finalize_lian2.py             →  lian2_final.json
  内联生成 app/lian2_data.js     →  APP 静态数据
  render_lian2_report.py        →  研究报告 HTML
  同步 assets / sw版本+1 / gradle 编译 / apksigner 签名 / README 追加

用法：
  python data/daily_refresh.py              # 正常：有新交易日才刷新
  python data/daily_refresh.py --force      # 忽略日期检测，强制刷新并打包
  python data/daily_refresh.py --check      # 只检测，不改动任何文件

输出末尾一行 JSON（SUMMARY: {...}），便于自动化任务解析。

技术研究用途，不构成投资建议；市场有风险，投资需谨慎。
"""
import os, re, sys, json, struct, shutil, subprocess, hashlib, datetime

BASE = os.path.dirname(os.path.abspath(__file__))            # .../data
ROOT = os.path.dirname(BASE)                                  # 工作区根
PY = sys.executable
FORCE = '--force' in sys.argv
CHECK_ONLY = '--check' in sys.argv

INDEX_DAY = 'D:/new_tdx/vipdoc/sh/lday/sh000001.day'  # 仅作历史回落，不再作为检测源
NET_DAY = os.path.join(BASE, 'daily_network.json')
FINAL_JSON = os.path.join(BASE, 'lian2_final.json')
APP_LIAN2 = os.path.join(ROOT, 'app', 'lian2_data.js')
SW_JS = os.path.join(ROOT, 'app', 'sw.js')
ASSETS = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'assets')
README = os.path.join(ROOT, 'android', 'README.md')
MEMORY_DIR = os.path.join(ROOT, '.workbuddy', 'memory')

def log(msg):
    print('[%s] %s' % (datetime.datetime.now().strftime('%H:%M:%S'), msg), flush=True)

def run(cmd, cwd=BASE, check=True):
    log('$ ' + ' '.join('"%s"' % c if ' ' in c else c for c in cmd))
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if r.stdout:
        print(r.stdout.rstrip(), flush=True)
    if r.returncode != 0:
        if r.stderr:
            print(r.stderr.rstrip(), flush=True)
        if check:
            raise RuntimeError('命令失败(exit %d): %s' % (r.returncode, cmd[0]))
    return r

def fetch_network_daily():
    """先拉网络日线（腾讯主/新浪备），确保检测到最新交易日。"""
    run([PY, os.path.join(BASE, 'fetch_daily_network.py')])

def idx_last_date():
    """指数最新交易日 YYYYMMDD：优先网络日线，回落通达信本地。"""
    if os.path.exists(NET_DAY):
        try:
            d = json.load(open(NET_DAY, encoding='utf-8'))
            idx = d.get('000001') or []
            if idx:
                return int(idx[-1]['date'])
        except Exception:
            pass
    # 回落：通达信本地（网络源失败时）
    if os.path.exists(INDEX_DAY):
        data = open(INDEX_DAY, 'rb').read()
        return struct.unpack('<I', data[-32:-28])[0]
    raise RuntimeError('指数日线缺失（网络与本地均无）')

def final_last_date():
    if not os.path.exists(FINAL_JSON):
        return 0
    try:
        return int(json.load(open(FINAL_JSON, encoding='utf-8'))['meta']['last_date'])
    except Exception:
        return 0

def gen_app_lian2():
    """从 lian2_final.json 生成 app/lian2_data.js（字段白名单，与 UI 渲染一致）"""
    D = json.load(open(FINAL_JSON, encoding='utf-8'))
    keys = ['code', 'name', 'date', 'pending', 'limit', 'ret_open', 'ret_close', 'is_lian',
            'score', 'level', 'scoreDetail', 'board', 'board_co_zt', 'board_rank_time',
            'pos60', 'bias20', 'first_time', 'first_src', 'seal_fund', 'vol_ratio',
            'idx_chg', 'idx_above_ma20', 'auction', 'auction_plan', 'buy_point',
            'buy_reason', 'buy_risk', 'b2risk', 'b2riskLevel', 'b2riskDetail',
            'd1_touch_2board', 'd1_broken_2board', 'hold_ratio', 'breaks', 'm5_bars']
    rows = [{k: t.get(k) for k in keys} for t in D['rows']]
    days = [{'date': d['date'], 'n': d['n'], 'lian': d['lian'],
             'pending': d['pending'], 'idx_chg': d['idx_chg']} for d in D['days']]
    out = {'meta': D['meta'], 'rows': rows, 'days': days}
    js = 'window.LIAN2_DATA = ' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';'
    open(APP_LIAN2, 'w', encoding='utf-8').write(js)
    return len(rows), len(days), sum(1 for r in rows if r['pending'])

def gen_app_review():
    """把 review_alerts.json 生成 app/review_alerts_data.js"""
    src = os.path.join(BASE, 'review_alerts.json')
    dst = os.path.join(ROOT, 'app', 'review_alerts_data.js')
    if not os.path.exists(src):
        return 0
    d = json.load(open(src, encoding='utf-8'))
    js = 'window.REVIEW_ALERTS = ' + json.dumps(d, ensure_ascii=False, separators=(',', ':')) + ';'
    open(dst, 'w', encoding='utf-8').write(js)
    return len(d.get('stocks', []))

def bump_sw_version():
    s = open(SW_JS, encoding='utf-8').read()
    m = re.search(r"ygc-monitor-v(\d+)", s)
    if not m:
        raise RuntimeError('sw.js 未找到缓存版本号')
    old = int(m.group(1)); new = old + 1
    s = s.replace('ygc-monitor-v%d' % old, 'ygc-monitor-v%d' % new, 1)
    open(SW_JS, 'w', encoding='utf-8').write(s)
    return old, new

def sync_assets():
    files = ['index.html', 'ui.js', 'main.js', 'css.css', 'api.js', 'engine.js', 'config.js',
             'record.js', 'sellmonitor.js', 'logger.js', 'review.js',
             'lian2_data.js', 'review_alerts_data.js', 'sw.js']
    for f in files:
        shutil.copy2(os.path.join(ROOT, 'app', f), os.path.join(ASSETS, f))
    return files

def build_and_sign(ver):
    # v45：把 APK 版本同步写入 Android 配置，使系统「应用信息」与界面版本一致
    import re
    gradle_path = os.path.join(ROOT, 'android', 'app', 'build.gradle')
    g = open(gradle_path, encoding='utf-8').read()
    g = re.sub(r'versionCode\s+\d+', 'versionCode %d' % ver, g, count=1)
    g = re.sub(r'versionName\s+"[^"]*"', 'versionName "v%d"' % ver, g, count=1)
    open(gradle_path, 'w', encoding='utf-8').write(g)
    java_home = os.path.join(ROOT, 'tools', 'jdk-17.0.21.1+2')
    env = os.environ.copy()
    env['JAVA_HOME'] = java_home
    env['PATH'] = os.path.join(java_home, 'bin') + os.pathsep + env.get('PATH', '')
    gradle = os.path.join(ROOT, 'tools', 'gradle-8.2.1', 'bin', 'gradle.bat')
    r = subprocess.run([gradle, 'assembleRelease', '--no-daemon'],
                       cwd=os.path.join(ROOT, 'android'), env=env,
                       capture_output=True, text=True, encoding='utf-8', errors='replace')
    print(r.stdout[-2500:].rstrip(), flush=True)
    if r.returncode != 0:
        print(r.stderr[-2000:].rstrip(), flush=True)
        raise RuntimeError('gradle 编译失败')
    java = os.path.join(java_home, 'bin', 'java.exe')
    signer = os.path.join(ROOT, 'tools', 'android-sdk', 'build-tools', '34.0.0', 'lib', 'apksigner.jar')
    unsigned = os.path.join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release-unsigned.apk')
    out_apk = os.path.join(ROOT, '月股池监控APP_v%d.apk' % ver)
    cmd = [java, '-jar', signer, 'sign',
           '--ks', os.path.join(ROOT, 'android', 'signing', 'yueguco.jks'),
           '--ks-key-alias', 'yueguco', '--ks-pass', 'pass:yueguco2026',
           '--key-pass', 'pass:yueguco2026',
           '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true',
           '--v3-signing-enabled', 'true', '-out', out_apk, unsigned]
    r = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True,
                       encoding='utf-8', errors='replace')
    if r.returncode != 0:
        raise RuntimeError('签名失败: ' + (r.stderr or r.stdout)[-800:])
    # 校验
    vcmd = [java, '-jar', signer, 'verify', '--print-certs', out_apk]
    vr = subprocess.run(vcmd, cwd=ROOT, env=env, capture_output=True, text=True,
                        encoding='utf-8', errors='replace')
    if vr.returncode != 0:
        raise RuntimeError('签名校验失败')
    shutil.copy2(out_apk, os.path.join(ROOT, '月股池监控APP.apk'))
    md5 = hashlib.md5(open(out_apk, 'rb').read()).hexdigest()
    size = os.path.getsize(out_apk)
    return os.path.basename(out_apk), md5, size

def append_text(path, text):
    with open(path, 'a', encoding='utf-8') as f:
        f.write(text)

def append_readme(text):
    """把版本记录插到免责声明之前，避免落在文末免责声明之后"""
    s = open(README, encoding='utf-8').read()
    marker = '## 免责声明'
    if marker in s:
        s = s.replace(marker, text.rstrip() + '\n\n' + marker, 1)
    else:
        s = s.rstrip() + '\n' + text
    open(README, 'w', encoding='utf-8').write(s)

def main():
    summary = {'ok': False, 'action': 'skip', 'reason': '', 'ver': 0}
    try:
        # 0) 先拉网络日线（检测前必须执行，否则永远看不到新交易日）
        if not CHECK_ONLY:
            log('=== 0/7 拉取网络日线（腾讯主/新浪备）===')
            fetch_network_daily()
        idx = idx_last_date()
        cur = final_last_date()
        log('指数最新交易日=%s  已有数据截至=%s' % (idx, cur))
        if not FORCE and idx <= cur:
            summary['reason'] = '无新交易日（指数=%s ≤ 数据=%s）' % (idx, cur)
            log('无需刷新：' + summary['reason'])
            print('SUMMARY: ' + json.dumps(summary, ensure_ascii=False), flush=True)
            return
        if CHECK_ONLY:
            summary['action'] = 'would_refresh'
            summary['reason'] = '检测到新交易日 %s（数据截至 %s）' % (idx, cur)
            log('检测模式：' + summary['reason'] + '，未改动文件')
            print('SUMMARY: ' + json.dumps(summary, ensure_ascii=False), flush=True)
            return

        # 1) 5分钟分时（强制补最新交易日，用于首封时间补推）
        log('=== 1/7 刷新5分钟分时 ===')
        run([PY, os.path.join(BASE, 'fetch_5m_onemonth.py'), '--force'])

        # 2) 数据链路
        log('=== 2/7 构建连板数据集 ===')
        run([PY, os.path.join(BASE, 'build_lian2_dataset.py')])
        log('=== 3/7 计算预测分 ===')
        run([PY, os.path.join(BASE, 'build_lian2_score.py')])
        log('=== 4/7 分时与二板风险增强 ===')
        run([PY, os.path.join(BASE, 'enrich_lian2_intraday.py')])
        log('=== 5/7 最终整合 ===')
        run([PY, os.path.join(BASE, 'finalize_lian2.py')])
        log('=== 5b/7 盘后复盘预警回算 ===')
        run([PY, os.path.join(BASE, 'build_review_alerts.py')])

        D = json.load(open(FINAL_JSON, encoding='utf-8'))
        new_last = D['meta']['last_date']
        pend = [t for t in D['rows'] if t.get('pending')]
        if not pend and not FORCE:
            summary['reason'] = '新交易日 %s 未产生首板样本，跳过打包' % new_last
            log(summary['reason'])
            print('SUMMARY: ' + json.dumps(summary, ensure_ascii=False), flush=True)
            return

        # 3) APP 数据 + 报告
        log('=== 6/7 生成APP数据与研究报表 ===')
        nrows, ndays, npend = gen_app_lian2()
        nreview = gen_app_review()
        log('盘后复盘 %d 只已写入 APP 数据' % nreview)
        run([PY, os.path.join(BASE, 'render_lian2_report.py')])

        # 4) 版本 + assets + 打包
        log('=== 7/7 版本升级与APK打包 ===')
        vold, vnew = bump_sw_version()
        sync_assets()
        apk, md5, size = build_and_sign(vnew)

        # 5) 文档与日志
        today = datetime.datetime.now().strftime('%Y-%m-%d %H:%M')
        pend_desc = '、'.join('%s %s(%d分%s)' % (t['code'], t['name'], t['score'], t['level'])
                             for t in pend) or '无'
        note = ('\n## v%d（%s）：每日自动刷新（新交易日 %s）\n'
                '- 指数出现新交易日 %s，自动重跑数据链路；数据截至 %s，已验证 %d 笔 / 待验证 %d 笔。\n'
                '- 待验证预测：%s。\n'
                '- 验证：全链路脚本通过；sw v%d→v%d，assets 同步 8 文件（含 api.js 自动择优与盘后复盘数据）。\n'
                '- **交付**：`%s`（主文件 `月股池监控APP.apk` 已同步），MD5 `%s`，%.2fMB，同一 keystore 签名，可覆盖安装。\n'
                % (vnew, today, new_last, idx, new_last, D['meta']['total'], D['meta']['pending_total'],
                   pend_desc, vold, vnew, apk, md5, size / 1048576.0))
        append_readme(note)

        os.makedirs(MEMORY_DIR, exist_ok=True)
        mem = os.path.join(MEMORY_DIR, datetime.datetime.now().strftime('%Y-%m-%d') + '.md')
        append_text(mem, '- 每日自动刷新 v%d：新交易日 %s，待验证预测 %s；%s MD5 %s。\n'
                    % (vnew, new_last, pend_desc, apk, md5))

        summary = {'ok': True, 'action': 'refreshed', 'idx': idx, 'data_last': new_last,
                   'total': D['meta']['total'], 'pending': D['meta']['pending_total'],
                   'pending_stocks': [{'code': t['code'], 'name': t['name'], 'score': t['score'],
                                       'level': t['level']} for t in pend],
                   'ver': vnew, 'apk': apk, 'md5': md5, 'size': size,
                   'rows': nrows, 'days': ndays}
        log('刷新完成：' + apk)
    except Exception as e:
        summary['reason'] = str(e)
        log('失败：' + str(e))
    print('SUMMARY: ' + json.dumps(summary, ensure_ascii=False), flush=True)
    if not summary['ok'] and summary['action'] != 'skip':
        sys.exit(1)

if __name__ == '__main__':
    main()
