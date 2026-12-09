'use strict';
const assert = require('node:assert/strict');
global.MarketStats = require('../static/js/core/stats.js');
const core = require('../static/js/core/desk-core.js');

// Set names come from reward names; Forma has no set.
assert.equal(core.rewardSet('Wyrm Prime Systems'), 'Wyrm Prime');
assert.equal(core.rewardSet('Wyrm Prime'), 'Wyrm Prime');
assert.equal(core.rewardSet('Dual Kamas Prime Handle'), 'Dual Kamas Prime');
assert.equal(core.rewardSet('Cobra & Crane Prime Blueprint'), 'Cobra & Crane Prime');
assert.equal(core.rewardSet('Kullervo Prime Neuroptics Blueprint'), 'Kullervo Prime');
assert.equal(core.rewardSet('Forma Blueprint'), null);
assert.equal(core.rewardSet('2X Forma Blueprint'), null);
assert.equal(core.rewardSet(null), null);

assert.deepEqual(core.relicBox(null), { version: 1, counts: {}, opened: [], grade: 'intact' });

const opened = (n, extra = {}) => ({
  id: 'o' + n,
  date: '2026-12-10',
  relic: 'axi_a24',
  grade: 'intact',
  slug: 'vitrica_prime_blueprint',
  name: 'Vitrica Prime Blueprint',
  ...extra
});
const box = core.relicBox({
  counts: { axi_a24: 3, lith_r6: 0, neo_r6: 2 },
  grade: 'radiant',
  opened: [
    opened(1),
    opened(2),
    opened(3, { slug: null, name: '2X Forma Blueprint' }),
    opened(4, { relic: 'lith_r6', slug: 'rauta_prime_blueprint', name: 'Rauta Prime Blueprint' })
  ]
});
// Zero counts are dropped; the chosen refinement is kept.
assert.deepEqual(box.counts, { axi_a24: 3, neo_r6: 2 });
assert.equal(box.grade, 'radiant');
assert.equal(core.relicBox({ counts: {}, grade: 'gold' }).grade, 'intact');

const s = core.relicBoxSummary(box);
assert.equal(s.held, 5);
assert.equal(s.opened, 4);
assert.deepEqual(s.perRelic, { axi_a24: 3, lith_r6: 1 });
assert.equal(s.rewards[0].name, 'Vitrica Prime Blueprint');
assert.equal(s.rewards[0].count, 2);
// Rewards without a slug (Forma) are still counted by name.
assert.equal(s.rewards.find(r => r.name === '2X Forma Blueprint').count, 1);
assert.deepEqual(core.relicBoxSummary(null), { held: 0, opened: 0, perRelic: {}, rewards: [] });

for (const bad of [
  { counts: { forma_a1: 1 } },
  { counts: { axi_a24: -1 } },
  { counts: { axi_a24: 1.5 } },
  { counts: { axi_a24: 100001 } },
  { counts: [] },
  { opened: 'x' },
  { opened: [opened(1, { grade: 'gold' })] },
  { opened: [opened(1, { relic: 'Axi A24' })] },
  { opened: [opened(1, { date: '12/10' })] },
  { opened: [opened(1, { name: '' })] },
  { opened: [opened(1, { slug: 'Bad Slug' })] }
])
  assert.throws(() => core.relicBox(bad), /核桃记录/);
assert.throws(() => core.relicBox({ opened: [opened(1), opened(1)] }), /重复/);
assert.throws(() => core.relicBox([]), /核桃记录/);

// The box travels with the inventory backup and is validated on import.
const backup = core.backup({ version: 2, items: {}, relicBox: box }, []);
assert.deepEqual(backup.relicBox.counts, { axi_a24: 3, neo_r6: 2 });
assert.equal(backup.relicBox.opened.length, 4);
assert.throws(
  () => core.backup({ version: 2, items: {}, relicBox: { counts: { bad: 1 } } }, []),
  /核桃记录/
);
assert.equal(core.backup({ version: 2, items: {} }, []).relicBox, undefined);
console.log('relic box ok');
