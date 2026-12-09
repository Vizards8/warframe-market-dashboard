#!/usr/bin/env python3
"""Rebuild data/relics.json from the official drop table and sync new Warframe Market items.

Dry run by default; pass --write to update data/relics.json and data/items.json.
Run it by hand after Digital Extremes publishes a new drop table. The scheduled Pages
job refreshes prices only and never touches these files.

Vault status is inferred: a relic that still has a drop source in the table is out of
the vault. The table has no vault flag, and the file records that.
"""

import argparse
import datetime as dt
import html
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
DROP_TABLE_URL = 'https://www.warframe.com/droptables'
WFM_ITEMS_URL = 'https://api.warframe.market/v2/items'
ERA_ZH = {'Lith': '古纪', 'Meso': '前纪', 'Neo': '中纪', 'Axi': '后纪'}
GRADES = ('exceptional', 'flawless', 'intact', 'radiant')
VAULT_NOTE = '入库状态由官方掉落表中是否仍有掉落来源推断，不是官方标记'
RELIC_NAME = r'\b(Lith|Meso|Neo|Axi) ([A-Z]\d{1,2}) Relic'


def download(url, headers=()):
    command = ['curl', '-sSL', '--fail', '--retry', '2', '--max-time', '180']
    for header in headers:
        command += ['-H', header]
    result = subprocess.run(command + [url], capture_output=True, timeout=200)
    if result.returncode:
        message = result.stderr.decode(errors='replace').strip()
        raise RuntimeError(f'下载失败 {url}：{message}')
    return result.stdout.decode('utf-8', errors='replace')


def fetch_wfm_items():
    # zh-hans responses carry both the Chinese and the English name.
    body = download(WFM_ITEMS_URL, ['Language: zh-hans', 'Platform: pc'])
    return json.loads(body)['data']


def parse_drop_table(raw):
    stamp = re.search(r'Last Update:</b>\s*([^<]+)', raw)
    start, end = raw.find('id="relicRewards"'), raw.find('id="relicByAvatar"')
    if not stamp or not 0 <= start < end:
        raise ValueError('掉落表页面结构变了：找不到更新日期或遗物奖励表')
    as_of = dt.datetime.strptime(stamp.group(1).strip(), '%d %B, %Y').date().isoformat()
    tables = {}
    for m in re.finditer(
        r'<th colspan="2">(Lith|Meso|Neo|Axi) ([A-Z]\d{1,2}) Relic '
        r'\((Intact|Exceptional|Flawless|Radiant)\)</th></tr>(.*?)(?=<tr class="blank-row"|$)',
        raw[start:end],
        re.S,
    ):
        era, code, grade, body = m.groups()
        rows = re.findall(r'<td>([^<]+)</td><td>\w+ \(([\d.]+)%\)</td>', body)
        tables[(era, code, grade.lower())] = [(html.unescape(n).strip(), float(p)) for n, p in rows]
    relics = sorted({(era, code) for era, code, _ in tables})
    if not relics:
        raise ValueError('掉落表里没有解析到任何遗物')
    for era, code in relics:
        for grade in GRADES:
            rows = tables.get((era, code, grade))
            if not rows or len(rows) != 6 or abs(sum(p for _, p in rows) - 100) > 0.02:
                raise ValueError(f'{era} {code} 的 {grade} 奖励不是 6 项或概率之和不是 100%')
    # Everything outside the relic contents tables: missions, bounties and enemy drops.
    outside = raw[:start] + raw[end:]
    droppable = {f'{e.lower()}_{c.lower()}' for e, c in re.findall(RELIC_NAME, outside)}
    return {'as_of': as_of, 'tables': tables, 'relics': relics, 'droppable': droppable}


def needed_names(parsed):
    """Lower-case English names of reward items and their sets, as WFM spells them."""
    names = set()
    for rows in parsed['tables'].values():
        for name, _ in rows:
            if 'Forma Blueprint' in name:
                continue
            names |= {name.lower(), name.lower() + ' blueprint'}
            match = re.match(r'^(.+? Prime)(?: |$)', name)
            if match:
                names.add(match.group(1).lower() + ' set')
    return names


def sync_items(items_doc, wfm_items, needed):
    """Add WFM items the drop table needs and fill in missing Chinese names.

    Only reward items and their sets are touched. The rest of the catalog is not this
    script's to change, even when WFM has newer entries.
    """
    have = {x['slug']: x for x in items_doc['data']}
    added, localized = [], []
    for item in wfm_items:
        if item['i18n']['en']['name'].lower() not in needed:
            continue
        local = have.get(item['slug'])
        if local is None:
            items_doc['data'].append(item)
            added.append(item['slug'])
        elif 'zh-hans' not in local['i18n'] and 'zh-hans' in item['i18n']:
            local['i18n'] = item['i18n']
            localized.append(item['slug'])
    return added, localized


def resolve(name, chance, by_name, pending):
    chance = int(chance) if chance == int(chance) else chance
    if 'Forma Blueprint' in name:
        return {'slug': None, 'name': name, 'chance': chance, 'tradable': False}
    # Sentinel main blueprints are listed without "Blueprint" ("Wyrm Prime").
    slug = by_name.get(name.lower()) or by_name.get(name.lower() + ' blueprint')
    if slug:
        return {'slug': slug, 'name': name, 'chance': chance, 'tradable': True}
    if not re.search(r' Prime\b', name):
        raise ValueError('商品目录里找不到奖励：' + name)
    # Listed in the drop table but not on WFM yet: keep the name, no quote is possible.
    slug = re.sub(r'[^a-z0-9]+', '_', name.lower()).strip('_')
    pending.add(slug)
    return {'slug': slug, 'name': name, 'chance': chance, 'tradable': False, 'pending': True}


def build_relics(parsed, old_doc, items):
    as_of = parsed['as_of']
    by_name = {x['i18n']['en']['name'].lower(): x['slug'] for x in items}
    old = {x['id']: x for x in old_doc['items']}
    ids = {f'{era.lower()}_{code.lower()}' for era, code in parsed['relics']}
    if old.keys() - ids:
        raise ValueError('新掉落表缺少旧遗物，页面结构可能变了：' + ', '.join(sorted(old.keys() - ids)))
    pending, built, changed, added = set(), [], [], []
    for era, code in parsed['relics']:
        rid = f'{era.lower()}_{code.lower()}'
        grades = {
            g: [resolve(n, p, by_name, pending) for n, p in parsed['tables'][(era, code, g)]]
            for g in GRADES
        }
        item = {
            'id': rid,
            'name': f'{era} {code}',
            'zh': f'{ERA_ZH[era]} {code}',
            'era': era,
            'grades': grades,
            'vaulted': rid not in parsed['droppable'],
        }
        if rid not in old:
            added.append(rid)
            item['since'] = as_of
        else:
            if 'since' in old[rid]:
                item['since'] = old[rid]['since']
            same = all(
                [(r['name'], r['chance']) for r in old[rid]['grades'][g]]
                == [(r['name'], r['chance']) for r in grades[g]]
                for g in GRADES
            )
            if not same:
                changed.append(rid)
        built.append(item)
    built.sort(key=lambda x: x['id'])
    doc = {
        'as_of': as_of,
        'source': DROP_TABLE_URL,
        'vaulted_note': VAULT_NOTE,
        'items': built,
    }
    vaulted = {x['id']: x['vaulted'] for x in built}
    report = {
        'as_of': as_of,
        'relics': len(built),
        'added': added,
        'changed': changed,
        'unvaulted': sum(1 for v in vaulted.values() if not v),
        'newly_vaulted': sorted(i for i, x in old.items() if not x['vaulted'] and vaulted[i]),
        'back_out': sorted(i for i, x in old.items() if x['vaulted'] and not vaulted[i]),
        'pending': sorted(pending),
    }
    return doc, report


def json_like(doc, like):
    """Serialize doc the way the existing file is written, or refuse."""
    for ensure_ascii in (False, True):
        dumped = json.dumps(json.loads(like), ensure_ascii=ensure_ascii, separators=(',', ':'))
        if dumped == like.strip():
            return json.dumps(doc, ensure_ascii=ensure_ascii, separators=(',', ':'))
    raise ValueError('data/items.json 的写法和脚本不一致，为避免整份重排，不改写')


def update(root, drop_table_html, wfm_items, write=False):
    data = Path(root) / 'data'
    parsed = parse_drop_table(drop_table_html)
    items_text = (data / 'items.json').read_text(encoding='utf-8')
    items_doc = json.loads(items_text)
    added_items, localized = sync_items(items_doc, wfm_items, needed_names(parsed))
    old_doc = json.loads((data / 'relics.json').read_text(encoding='utf-8'))
    doc, report = build_relics(parsed, old_doc, items_doc['data'])
    report.update(items_added=added_items, items_localized=localized)
    if write:
        relics_out = json.dumps(doc, ensure_ascii=False, separators=(',', ':'))
        items_out = json_like(items_doc, items_text)
        (data / 'relics.json').write_text(relics_out, encoding='utf-8')
        (data / 'items.json').write_text(items_out, encoding='utf-8')
    return report


def show(report, write):
    print(f"掉落表日期 {report['as_of']}，共 {report['relics']} 个遗物，{report['unvaulted']} 个仍在掉落")
    print(f"新增遗物 {len(report['added'])} 个：{', '.join(report['added']) or '无'}")
    print(f"旧遗物掉落有变化 {len(report['changed'])} 个：{', '.join(report['changed']) or '无'}")
    print(f"新进入库 {len(report['newly_vaulted'])} 个：{', '.join(report['newly_vaulted']) or '无'}")
    print(f"重新出库 {len(report['back_out'])} 个：{', '.join(report['back_out']) or '无'}")
    print(f"新增商品 {len(report['items_added'])} 个：{', '.join(report['items_added']) or '无'}")
    print(f"补中文名 {len(report['items_localized'])} 个：{', '.join(report['items_localized']) or '无'}")
    print(f"WFM 还没上架的奖励：{', '.join(report['pending']) or '无'}")
    print('已写入 data/relics.json 和 data/items.json' if write else '只是预览；加 --write 才会写文件')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--write', action='store_true', help='写入数据文件（默认只预览）')
    parser.add_argument('--drop-table', help='用本地保存的掉落表 HTML，不下载')
    parser.add_argument('--wfm-items', help='用本地保存的 WFM 商品列表 JSON（含 data 字段），不下载')
    args = parser.parse_args(argv)
    if args.drop_table:
        raw = Path(args.drop_table).read_text(encoding='utf-8', errors='replace')
    else:
        # The official page redirects to a CDN copy; curl follows it.
        raw = download(DROP_TABLE_URL)
    if args.wfm_items:
        wfm_items = json.loads(Path(args.wfm_items).read_text(encoding='utf-8'))['data']
    else:
        wfm_items = fetch_wfm_items()
    show(update(ROOT, raw, wfm_items, args.write), args.write)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, RuntimeError, OSError) as error:
        sys.exit('失败：' + str(error))
