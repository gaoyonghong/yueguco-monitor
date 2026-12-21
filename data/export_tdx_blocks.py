# -*- coding: utf-8 -*-
"""把通达信自定义板块导出为 APP 内置 JSON（名称映射 + 成分股）"""
import os, re, json
BD = 'D:/new_tdx/T0002/blocknew'
BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)

# 1) 名称映射（cfg 中 名称\0代号\0 交替）
raw = open(os.path.join(BD, 'blocknew.cfg'), 'rb').read()
parts = [p.decode('gbk', 'ignore').strip() for p in raw.split(b'\x00') if p.strip()]
name_map = {}
for i, p in enumerate(parts):
    if re.match(r'^[A-Z0-9]{2,12}$', p) and i > 0:
        prev = parts[i - 1]
        if prev and not re.match(r'^[A-Z0-9]{2,12}$', prev):
            name_map[p] = prev
# 补充硬编码（cfg 中未映射但存在的板块）
name_map.setdefault('PCB', 'PCB')
name_map.setdefault('zxg', '自选股')
name_map.setdefault('YGC', '月股池')

# 2) 逐个 blk 解析成分（7位：市场位+6位代码）
blocks = []
for blk in sorted(glob_files := __import__('glob').glob(os.path.join(BD, '*.blk'))):
    key = os.path.splitext(os.path.basename(blk))[0]
    if key in ('tjg',):  # 条件股，跳过
        continue
    try:
        content = open(blk, 'rb').read().decode('gbk', 'ignore')
    except Exception:
        continue
    codes = []
    for m in re.finditer(r'(\d{7})', content):
        v = m.group(1)
        mkt = '1' if v[0] == '1' else '0'
        code = v[1:]
        if code.startswith(('0', '3', '6', '8', '4')) and code not in [c['code'] for c in codes]:
            codes.append({'code': code, 'mkt': mkt, 'secid': mkt + '.' + code})
    if not codes:
        continue
    name = name_map.get(key, key)
    blocks.append({'key': key, 'name': name, 'count': len(codes), 'stocks': codes})

blocks.sort(key=lambda x: -x['count'])
out = {'exported': '2026-12-10', 'blocks': blocks}
p = os.path.join(BASE, 'tdx_blocks.json')
json.dump(out, open(p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('导出板块数:', len(blocks))
for b in blocks:
    print(f"  {b['key']:<10} {b['name']:<10} {b['count']:>4}只")
print('JSON大小:', os.path.getsize(p), 'bytes →', p)
