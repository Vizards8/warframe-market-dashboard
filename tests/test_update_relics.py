"""Check the drop table parser and relic data rebuild without network access."""

import json
from pathlib import Path
import tempfile
import unittest

from scripts import update_relics

REWARDS = [
    ('A Prime Blueprint', 25.33),
    ('B Prime Barrel', 25.33),
    ('Forma Blueprint', 25.33),
    ('C Prime', 11),
    ('D Prime Stock', 11),
    ('E Prime Handle', 2),
]


def drop_html(relics, sources=(), stamp='09 December, 2026'):
    tables = ''
    for era, code in relics:
        for grade in ('Intact', 'Exceptional', 'Flawless', 'Radiant'):
            rows = ''.join(f'<tr><td>{n}</td><td>Uncommon ({p:.2f}%)</td></tr>' for n, p in REWARDS)
            tables += (
                f'<tr><th colspan="2">{era} {code} Relic ({grade})</th></tr>{rows}'
                '<tr class="blank-row"><td class="blank-row" colspan="2"></td></tr>'
            )
    by_source = ''.join(f'<tr><td></td><td>{n} Relic</td><td>Rare (4.51%)</td></tr>' for n in sources)
    return (
        f'<p><b>Last Update:</b>  {stamp} <h3>Disclaimer:</h3>'
        f'<h3 id="relicRewards">Relics:</h3><table>{tables}</table>'
        f'<h3 id="relicByAvatar">Relic Drops by Source:</h3><table>{by_source}</table>'
    )


def item(slug, name, zh=None):
    i18n = {'en': {'name': name}}
    if zh:
        i18n = {'zh-hans': {'name': zh}, **i18n}
    return {'slug': slug, 'i18n': i18n}


CATALOG = [
    item('a_prime_blueprint', 'A Prime Blueprint', '甲'),
    item('b_prime_barrel', 'B Prime Barrel', '乙'),
    item('c_prime_blueprint', 'C Prime Blueprint', '丙'),
    item('e_prime_handle', 'E Prime Handle', '戊'),
]


class UpdateRelicsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        (self.root / 'data').mkdir()
        self.write_data(CATALOG, [])

    def write_data(self, catalog, relics):
        doc = {'apiVersion': '0.1', 'data': catalog, 'error': None}
        text = json.dumps(doc, ensure_ascii=False, separators=(',', ':'))
        (self.root / 'data/items.json').write_text(text, encoding='utf-8')
        old = {'as_of': '2026-10-21', 'source': 'x', 'items': relics}
        (self.root / 'data/relics.json').write_text(json.dumps(old))

    def relics(self):
        return json.loads((self.root / 'data/relics.json').read_text())['items']

    def test_parse_reads_date_relics_and_sources(self):
        raw = drop_html([('Axi', 'A1'), ('Lith', 'B2')], sources=['Lith B2'])
        parsed = update_relics.parse_drop_table(raw)
        self.assertEqual(parsed['as_of'], '2026-12-09')
        self.assertEqual(parsed['relics'], [('Axi', 'A1'), ('Lith', 'B2')])
        self.assertEqual(parsed['droppable'], {'lith_b2'})

    def test_parse_rejects_pages_that_changed_shape(self):
        with self.assertRaises(ValueError):
            update_relics.parse_drop_table('<html>nothing</html>')
        broken = drop_html([('Axi', 'A1')]).replace('Uncommon (25.33%)', 'Uncommon (24.00%)', 1)
        with self.assertRaises(ValueError):
            update_relics.parse_drop_table(broken)

    def test_rewards_resolve_to_catalog_pending_or_forma(self):
        update_relics.update(self.root, drop_html([('Axi', 'A1')]), [], write=True)
        rewards = {r['name']: r for r in self.relics()[0]['grades']['intact']}
        self.assertEqual(rewards['A Prime Blueprint']['slug'], 'a_prime_blueprint')
        # A sentinel is listed without "Blueprint" but WFM names the blueprint.
        self.assertEqual(rewards['C Prime']['slug'], 'c_prime_blueprint')
        self.assertEqual(rewards['Forma Blueprint'], {
            'slug': None, 'name': 'Forma Blueprint', 'chance': 25.33, 'tradable': False
        })
        pending = rewards['D Prime Stock']
        self.assertEqual((pending['slug'], pending['tradable'], pending['pending']), ('d_prime_stock', False, True))
        self.assertEqual(rewards['E Prime Handle']['chance'], 2)

    def test_unknown_non_prime_reward_is_an_error(self):
        raw = drop_html([('Axi', 'A1')]).replace('B Prime Barrel', 'Mystery Thing')
        with self.assertRaises(ValueError):
            update_relics.update(self.root, raw, [])

    def test_vault_since_and_idempotence(self):
        first = drop_html([('Axi', 'A1'), ('Lith', 'B2')], sources=['Axi A1'], stamp='21 October, 2026')
        update_relics.update(self.root, first, [], write=True)
        by_id = {x['id']: x for x in self.relics()}
        self.assertFalse(by_id['axi_a1']['vaulted'])
        self.assertTrue(by_id['lith_b2']['vaulted'])
        second = drop_html(
            [('Axi', 'A1'), ('Lith', 'B2'), ('Neo', 'C3')], sources=['Neo C3', 'Lith B2']
        )
        report = update_relics.update(self.root, second, [], write=True)
        by_id = {x['id']: x for x in self.relics()}
        self.assertEqual(report['added'], ['neo_c3'])
        self.assertEqual(report['newly_vaulted'], ['axi_a1'])
        self.assertEqual(report['back_out'], ['lith_b2'])
        # The batch an older relic arrived in is kept; only the new one is dated now.
        self.assertEqual(by_id['axi_a1']['since'], '2026-10-21')
        self.assertEqual(by_id['neo_c3']['since'], '2026-12-09')
        text = (self.root / 'data/relics.json').read_text()
        again = update_relics.update(self.root, second, [], write=True)
        self.assertEqual((self.root / 'data/relics.json').read_text(), text)
        self.assertEqual((again['added'], again['changed']), ([], []))

    def test_missing_old_relic_aborts_without_writing(self):
        update_relics.update(self.root, drop_html([('Axi', 'A1'), ('Lith', 'B2')]), [], write=True)
        before = (self.root / 'data/relics.json').read_text()
        with self.assertRaises(ValueError):
            update_relics.update(self.root, drop_html([('Axi', 'A1')]), [], write=True)
        self.assertEqual((self.root / 'data/relics.json').read_text(), before)

    def test_dry_run_writes_nothing(self):
        before = [(self.root / f'data/{n}').read_text() for n in ('items.json', 'relics.json')]
        update_relics.update(self.root, drop_html([('Axi', 'A1')]), [item('x', 'X')])
        after = [(self.root / f'data/{n}').read_text() for n in ('items.json', 'relics.json')]
        self.assertEqual(before, after)

    def catalog(self):
        text = (self.root / 'data/items.json').read_text()
        return {x['slug']: x for x in json.loads(text)['data']}

    def test_only_reward_items_and_their_sets_are_added(self):
        wfm = [
            item('d_prime_stock', 'D Prime Stock', '丁'),
            item('a_prime_set', 'A Prime Set', '甲套装'),
            item('unrelated_thing', 'Unrelated Thing', '无关'),
            item('a_prime_blueprint', 'A Prime Blueprint', '改名不应生效'),
        ]
        report = update_relics.update(self.root, drop_html([('Axi', 'A1')]), wfm, write=True)
        self.assertEqual(report['items_added'], ['d_prime_stock', 'a_prime_set'])
        self.assertEqual(report['items_localized'], [])
        catalog = self.catalog()
        self.assertNotIn('unrelated_thing', catalog)
        self.assertEqual(catalog['a_prime_blueprint']['i18n']['zh-hans']['name'], '甲')
        # Now listed on WFM, so the reward resolves to a real quote slug, not pending.
        rewards = {r['name']: r for r in self.relics()[0]['grades']['intact']}
        self.assertTrue(rewards['D Prime Stock']['tradable'])
        self.assertNotIn('pending', rewards['D Prime Stock'])

    def test_missing_chinese_names_are_filled_in(self):
        self.write_data(CATALOG + [item('d_prime_stock', 'D Prime Stock')], [])
        wfm = [item('d_prime_stock', 'D Prime Stock', '丁'), item('other', 'Other', '其他')]
        report = update_relics.update(self.root, drop_html([('Axi', 'A1')]), wfm, write=True)
        self.assertEqual((report['items_added'], report['items_localized']), ([], ['d_prime_stock']))
        self.assertEqual(self.catalog()['d_prime_stock']['i18n']['zh-hans']['name'], '丁')


if __name__ == '__main__':
    unittest.main()
