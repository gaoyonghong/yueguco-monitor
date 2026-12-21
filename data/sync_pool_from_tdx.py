# -*- coding: utf-8 -*-
"""
sync_pool_from_tdx.py —— 把通达信月股池(YGC.blk)同步到 APP 内置快照
================================================================
用途：静态同步（打包时用）。读取 D:/new_tdx/T0002/blocknew/YGC.blk 的最新成分，
      保留已有中文名称映射，更新：
        1) app/blocks.js   里的 TDX_BLOCKS.YGC 成分
        2) app/config.js   里的 POOL 常量（默认监控池）
  动态同步（运行时增删）走 tdx_bridge/bridge.py 的 /pool 接口，见其 README。

用法：python data/sync_pool_from_tdx.py [block_key] [block_name]
     默认 block_key=YGC, block_name=月股池
================================================================
技术研究用途，不构成投资建议；市场有风险，投资需谨慎。
"""
import os, re, json, sys

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)
TDX_BLOCK_DIR = r'D:/new_tdx/T0002/blocknew'
KEY = sys.argv[1] if len(sys.argv) > 1 else 'YGC'
NAME = sys.argv[2] if len(sys.argv) > 2 else '月股池'


def read_block(key):
    path = os.path.join(TDX_BLOCK_DIR, key + '.blk')
    if not os.path.exists(path):
        raise SystemExit('板块文件不存在: ' + path)
    content = open(path, 'rb').read().decode('gbk', 'ignore')
    out, seen = [], set()
    for m in re.finditer(r'(\d{7})', content):
        v = m.group(1)
        mkt = '1' if v[0] == '1' else '0'
        code = v[1:]
        if code.startswith(('0', '3', '6', '8', '4')) and code not in seen:
            seen.add(code)
            out.append({'code': code, 'mkt': mkt, 'secid': mkt + '.' + code})
    return out


# 名称映射：优先从 config.js POOL、blocks.js 现有成分继承
def existing_names():
    names = {}
    cfg = open(os.path.join(ROOT, 'app', 'config.js'), encoding='utf-8').read()
    for m in re.finditer(r'\{"code":"(\d{6})","name":"([^"]*)"', cfg):
        names[m.group(1)] = m.group(2)
    bl = open(os.path.join(ROOT, 'app', 'blocks.js'), encoding='utf-8').read()
    for m in re.finditer(r'\{"code":"(\d{6})","mkt":"\d","secid":"[^"]*","name":"([^"]*)"\}', bl):
        names.setdefault(m.group(1), m.group(2))
    return names


stocks = read_block(KEY)
names = existing_names()
unknown = [s for s in stocks if s['code'] not in names]
if unknown:
    # 新增代码用腾讯行情接口补名称（GBK），失败则回退代码本身
    import urllib.request
    for s in unknown:
        sym = ('sh' if s['mkt'] == '1' else 'sz') + s['code']
        try:
            req = urllib.request.Request('https://qt.gtimg.cn/q=' + sym,
                                         headers={'User-Agent': 'Mozilla/5.0'})
            t = urllib.request.urlopen(req, timeout=6).read().decode('gbk', 'ignore')
            parts = t.split('~')
            s['name'] = parts[2] if len(parts) > 2 and parts[2] else s['code']
        except Exception:
            s['name'] = s['code']
for s in stocks:
    s['name'] = names.get(s['code'], s['name'])
print('通达信 %s(%s): %d 只' % (KEY, NAME, len(stocks)))
print('新增代码:', [(s['code'], s['name']) for s in unknown] or '无')

# 1) 更新 app/blocks.js 里的对应板块
bl_path = os.path.join(ROOT, 'app', 'blocks.js')
bl = open(bl_path, encoding='utf-8').read()
head = bl[:bl.index('const TDX_BLOCKS = ')]
j = json.loads(bl[bl.index('{'):bl.rindex('}') + 1])
found = False
for b in j['blocks']:
    if b['key'] == KEY:
        b['stocks'] = stocks
        b['count'] = len(stocks)
        found = True
        break
if not found:
    j['blocks'].insert(0, {'key': KEY, 'name': NAME, 'count': len(stocks), 'stocks': stocks})
j['exported'] = __import__('datetime').date.today().isoformat()
open(bl_path, 'w', encoding='utf-8').write(head + 'const TDX_BLOCKS = ' + json.dumps(j, ensure_ascii=False, separators=(',', ':')) + ';\n')

# 2) 更新 app/config.js 里的 POOL 常量
cfg_path = os.path.join(ROOT, 'app', 'config.js')
cfg = open(cfg_path, encoding='utf-8').read()
pool_json = json.dumps(stocks, ensure_ascii=False, separators=(',', ':'))
# 保持字段顺序 code/name/secid/mkt（POOL 原格式）
pool_ordered = [{'code': s['code'], 'name': s['name'], 'secid': s['secid'], 'mkt': s['mkt']} for s in stocks]
pool_json = json.dumps(pool_ordered, ensure_ascii=False, separators=(',', ':'))
cfg = re.sub(r'const POOL = \[.*?\];', 'const POOL = ' + pool_json + ';', cfg, count=1, flags=re.S)
open(cfg_path, 'w', encoding='utf-8').write(cfg)

print('已更新 app/blocks.js 与 app/config.js（POOL %d 只）' % len(stocks))
print('注意：静态同步后需重新打包 APK 才生效；动态增删请用 tdx_bridge 桥接。')
