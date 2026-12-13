'use strict';
const assert = require('node:assert/strict');
global.MarketStats = require('../static/js/core/stats.js');
const core = require('../static/js/core/desk-core.js');
const now = Date.parse('2026-10-21T08:00:00Z');
const m = {
  orders_at: '2026-10-21T07:00:00Z',
  orders: {
    sell: [{ price: 50, quantity: 1 }],
    buy: [
      { price: 40, quantity: 1 },
      { price: 30, quantity: 2 }
    ]
  },
  stats_at: '2026-10-21T07:00:00Z',
  stats: { end: '2026-10-20', history: [{ date: '2026-10-20', price: 100, volume: 1 }] }
};
assert.equal(core.target(m, 'sell', now).value, 50);
assert.equal(core.target(m, 'mean30', now).value, 100);
assert.equal(core.target(m, 'buy', now).value, 40);
assert.equal(core.target(m, 'sell', now).valid, true);
assert.equal(core.target({ ...m, orders_error: 'network' }, 'sell', now).valid, false);
// Old order snapshots stay usable; only failed queries are rejected.
assert.equal(core.target({ ...m, orders_at: '2026-10-20T07:00:00Z' }, 'sell', now).valid, true);
assert.equal(core.target({}, 'sell', now).value, null);
assert.deepEqual(core.depth(m.orders.buy, 5), { value: 100, covered: 3, left: 2 });
assert.equal(
  core.sets(
    {
      parts: [
        { slug: 'a', quantity: 2 },
        { slug: 'b', quantity: 1 }
      ]
    },
    { a: { quantity: 7, reserve: 2 }, b: { quantity: 4, reserve: 1 } }
  ),
  2
);
const events = [
  { id: '1', slug: 'a', type: 'buy', quantity: 2, price: 10 },
  { id: '2', slug: 'a', type: 'buy', quantity: 3, price: 20 },
  { id: '3', slug: 'a', type: 'sell', quantity: 3, price: 50 }
];
const l = core.ledger(events);
assert.equal(l.realized, 110);
assert.equal(l.remaining, 40);
assert.equal(l.holdingCosts.a, 20);
assert.equal(core.ledger(events.slice(0, 2)).remaining, 80); // Undoing sale restores lots.
const unknown = core.ledger([
  { id: '1', slug: 'a', type: 'opening', quantity: 2, price: null },
  { id: '2', slug: 'a', type: 'sell', quantity: 1, price: 50 }
]);
assert.equal(unknown.realized, 0);
assert.equal(unknown.unknown, 1);
assert.equal(unknown.unpriced, 1);
const corrected = core.ledger([
  { id: '1', slug: 'a', type: 'buy', quantity: 2, price: 10 },
  { id: '2', slug: 'a', type: 'adjust', quantity: -1 },
  { id: '3', slug: 'a', type: 'sell', quantity: 1, price: 20 }
]);
assert.equal(corrected.realized, 10);
const snapshot = {
  at: '2026-10-21T07:00:00Z',
  activation: '2026-10-21T06:00:00Z',
  expiry: '2026-10-21T10:00:00Z'
};
assert.equal(core.baro(snapshot, now), 'active');
assert.equal(core.baro({ ...snapshot, error: '403' }, now), 'active');
assert.equal(core.baro({ ...snapshot, at: '2026-10-20T07:00:00Z' }, now), 'active');
assert.equal(core.baro({ ...snapshot, expiry: '2026-10-21T07:30:00Z' }, now), 'departed');
assert.deepEqual(
  core.budget(
    [
      { slug: 'a', ducats: 100, credits: 5000 },
      { slug: 'b', ducats: null, credits: null }
    ],
    { a: 2, b: 1 }
  ),
  { ducats: 200, credits: 10000, incomplete: 1 }
);
const raw = {
  version: 2,
  items: { a: { quantity: 3, reserve: 1, cost: 20, target: 50, note: 'hello' } },
  transactions: [{ id: '1', slug: 'a', type: 'buy', quantity: 3, price: 20, date: '2026-10-21' }],
  relicPresets: [{ name: 'Test', relics: [{ id: 'lith_a1', grade: 'radiant' }, null, null, null] }],
  baroBudget: { ducats: 2000 },
  targetBasis: 'buy'
};
const copy = core.backup(raw, [{ slug: 'a' }]);
assert.equal(copy.items.a.reserve, 1);
assert.equal(copy.transactions[0].price, 20);
assert.equal(copy.relicPresets[0].relics[0].grade, 'radiant');
assert.equal(copy.targetBasis, 'buy');
assert.throws(() =>
  core.backup({ ...raw, items: { a: { quantity: 3, reserve: 4 } } }, [{ slug: 'a' }])
);
assert.throws(() =>
  core.backup({ ...raw, transactions: [{ ...raw.transactions[0], price: -1 }] }, [{ slug: 'a' }])
);
assert.throws(() => core.backup({ ...raw, items: { unknown: { quantity: 1 } } }, [{ slug: 'a' }]));
console.log(
  '玩家决策：报价时效、有限买单深度、自用凑套、FIFO/未知成本、货单时效、预算及备份验证通过'
);

assert.equal(core.manualCurrent('2026-10-20T08:00:00Z', now), true);
assert.equal(core.manualCurrent('2026-10-18T08:00:00Z', now), false);
assert.equal(core.manualCurrent(undefined, now), false);
assert.equal(core.fresh('2026-10-21T07:30:00Z', null, now), true);
assert.equal(core.fresh('2026-10-21T05:00:00Z', null, now), true);
assert.equal(core.fresh('2026-10-22T08:00:00Z', null, now), false);
assert.equal(core.contactable('2026-10-21T07:30:00Z', null, now), true);
assert.equal(core.contactable('2026-10-21T05:00:00Z', null, now), false);
assert.equal(core.analysisFresh('2026-10-20T09:00:00Z', null, now), true);
assert.equal(core.analysisFresh('2026-10-19T07:59:59Z', null, now), false);
// Order snapshots have no age limit; statistics keep their own checks.
const sixHourStats = { ...m, stats_at: '2026-10-21T02:00:00Z', orders_at: '2026-10-21T02:00:00Z' };
assert.equal(core.statsFresh(sixHourStats, now), true);
assert.equal(core.analysisStatsFresh({ ...m, stats_at: '2026-10-20T09:00:00Z' }, now), true);
assert.equal(core.analysisStatsFresh({ ...m, stats_at: '2026-10-19T07:59:59Z' }, now), false);
const delayedNow = now + 10 * 86400000;
assert.equal(core.analysisStatsUsable(m, delayedNow), true);
assert.equal(core.analysisStatsFresh(m, delayedNow), false);
assert.equal(core.target(m, 'mean30', delayedNow).valid, true);
assert.equal(core.target(m, 'sell', delayedNow).valid, true);
assert.equal(core.analysisStatsUsable({ ...m, stats: {} }, delayedNow), false);
assert.equal(core.analysisStatsUsable({ ...m, stats: { ...m.stats, history: [] } }, delayedNow), false);
assert.equal(core.target(sixHourStats, 'mean30', now).valid, true);
assert.equal(core.rewardQuote(sixHourStats, now).valid, true);
assert.equal(core.target(sixHourStats, 'sell', now).valid, true);
assert.equal(core.statsFresh({ ...m, stats_at: '2026-10-21T00:00:00Z' }, now), false);
assert.equal(core.statsFresh({ ...m, stats_error: '429' }, now), false);
assert.equal(core.statsFresh({ ...m, stats_at: '2026-10-22T00:00:00Z' }, now), false);
assert.equal(core.statsFresh({ ...m, stats: { ...m.stats, end: '2026-10-21' } }, now), false);
assert.equal(core.statsFresh({ ...m, stats: { ...m.stats, end: '2026-10-16' } }, now), false);
assert.equal(core.statsFresh({ ...m, stats: {} }, now), false);
assert.throws(() => core.backup({ ...raw, items: { a: { quantity: 4 } } }, [{ slug: 'a' }]));
assert.throws(() =>
  core.backup({ ...raw, transactions: [{ ...raw.transactions[0], slug: 'b' }] }, [
    { slug: 'a' },
    { slug: 'b' }
  ])
);
assert.throws(() =>
  core.backup({ ...raw, transactions: [{ ...raw.transactions[0], type: 'sell' }] }, [{ slug: 'a' }])
);

assert.deepEqual(core.budget([{ slug: 'a', ducats: 100, credits: null }], { a: 2 }), {
  ducats: 200,
  credits: 0,
  incomplete: 2
});

// A returned trader's older high average must not be advertised as an executable profit.
const baroMarket = {
  ...m,
  stats: {
    end: '2026-10-20',
    history: [
      { date: '2026-10-01', price: 100, volume: 30 },
      { date: '2026-10-20', price: 60, volume: 10 }
    ]
  }
};
const baroItem = { ducats: 300, credits: 150000 };
const value = core.baroValue(baroItem, baroMarket, { ducatCost: 5, creditCost: 10 }, now);
assert.equal(value.history, 60); // min(7d,30d), not the inflated older mean.
assert.equal(value.current, 50); // Live asking price remains visibly separate.
assert.equal(value.efficiency, 20);
assert.ok(Math.abs(value.currentEfficiency - 50 / 3) < 1e-10);
assert.equal(value.net, 43.5);
assert.equal(value.eligible, true);
assert.equal(core.baroValue(baroItem, baroMarket, { ducatCost: 5 }, now).net, null);
assert.equal(
  core.baroValue(baroItem, { ...baroMarket, orders_error: 'HTTP 429' }, {}, now).eligible,
  false
);
assert.equal(
  core.baroValue(baroItem, { ...baroMarket, stats_at: '2026-10-20T07:00:00Z' }, {}, now).eligible,
  true
);
assert.equal(
  core.baroValue(
    baroItem,
    {
      ...baroMarket,
      stats: { end: '2026-10-20', history: [{ date: '2026-10-20', price: 60, volume: 2 }] }
    },
    {},
    now
  ).eligible,
  false
);
assert.equal(core.baroValue({ ducats: null }, baroMarket, {}, now).efficiency, null);
console.log('奸商购买参考：历史/挂价分离、双资源成本、报价过期与低记录量不推荐');

const eventMarket = {
  ...baroMarket,
  stats: {
    end: '2026-10-20',
    history: [
      ...Array.from({ length: 30 }, (_, i) => ({
        date: new Date(Date.parse('2026-09-01T00:00:00Z') + i * 86400000)
          .toISOString()
          .slice(0, 10),
        price: 100,
        volume: 30
      })),
      { date: '2026-10-01', price: 40, volume: 80 },
      { date: '2026-10-02', price: 45, volume: 80 },
      ...Array.from({ length: 7 }, (_, i) => ({
        date: new Date(Date.parse('2026-10-03T00:00:00Z') + i * 86400000)
          .toISOString()
          .slice(0, 10),
        price: 60,
        volume: 30
      })),
      ...Array.from({ length: 7 }, (_, i) => ({
        date: new Date(Date.parse('2026-10-10T00:00:00Z') + i * 86400000)
          .toISOString()
          .slice(0, 10),
        price: 100,
        volume: 30
      }))
    ]
  }
};
const eventValue = core.baroValue(
  { ducats: 300, credits: 150000 },
  eventMarket,
  {},
  now,
  { activation: '2026-10-01T00:00:00Z', expiry: '2026-10-03T00:00:00Z' }
);
assert.equal(eventValue.baseline, 100);
assert.equal(eventValue.target90, 90);
assert.equal(eventValue.recoveryDays, 12);
assert.equal(eventValue.highEfficiency, 30);
assert.ok(Math.abs(eventValue.netPer100 - (30 - 100 / 15)) < 1e-10);
assert.ok(eventValue.dailyVolume > 0);
assert.equal(eventValue.decision.label, '优先考虑');
assert.equal(eventValue.eventActive, false);
// A missing exchange cost must not be reported as missing trade history.
const noCostValue = core.baroValue({ ducats: null }, eventMarket, {}, now);
assert.equal(noCostValue.statsValid, true);
assert.equal(noCostValue.costValid, false);
assert.ok(noCostValue.dailyVolume > 0);
assert.equal(noCostValue.netPer100, null);
assert.equal(core.baroHolding(noCostValue).reason, '缺少杜卡德兑换成本');
assert.equal(
  core.baroHolding({ ...eventValue, netPer100: null, volatilityValid: false }).reason,
  '价格波动不足，暂不估算高位回款'
);
assert.equal(
  core.baroHolding({ ...eventValue, statsValid: false }).reason,
  '缺少有效成交统计'
);
const delayedBaro = core.baroValue(
  { ducats: 300, credits: 150000 }, eventMarket, {}, delayedNow,
  { activation: '2026-10-01T00:00:00Z', expiry: '2026-10-03T00:00:00Z' }
);
assert.equal(delayedBaro.statsValid, true);
assert.equal(delayedBaro.statsOutdated, true);
assert.equal(delayedBaro.netPer100, eventValue.netPer100);
assert.equal(core.baroHolding(delayedBaro).label, '值得囤');
assert.equal(
  core.baroHolding(eventValue, null).label,
  '值得囤'
);
assert.equal(
  core.baroHolding({ ...eventValue, netPer100: -1 }, { days: 10 }).label,
  '不建议囤'
);
assert.equal(
  core.baroHolding({ ...eventValue, statsValid: false }, { days: 10 }).label,
  '数据不足'
);
// A rising/falling trend should use the qualified 90-day high, not flatten to
// one long average. The high is a rolling 7-day VWAP with a volume floor.
const trendHistory = Array.from({ length: 45 }, (_, i) => ({
  date: new Date(Date.parse('2026-09-01T00:00:00Z') + i * 86400000)
    .toISOString()
    .slice(0, 10),
  price: i < 7 ? 100 : i < 20 ? 50 : i < 39 ? 70 : 80,
  volume: 30
}));
const trendValue = core.baroValue(
  { ducats: 300, credits: 0 },
  {
    ...m,
    stats_at: '2026-10-15T07:00:00Z',
    stats: { end: '2026-10-15', history: trendHistory }
  },
  {},
  Date.parse('2026-10-16T08:00:00Z'),
  { activation: '2026-10-10T00:00:00Z', expiry: '2026-10-12T00:00:00Z' }
);
assert.equal(trendValue.peak90, 100);
assert.equal(trendValue.target90, 90);
assert.equal(trendValue.peak90Volume, 210);
console.log('奸商简化判断：活动周末排除、90% 回款、恢复时间、长期日均成交和综合判断验证通过');
// Ducat route: whole-item rounding, finite order depth, and separate historical/instant outcomes.
const part = { kind: 'component', tags: ['prime', 'component'], ducats: 45 };
const target = { ducats: 100, credits: 200000 };
const pm = {
  orders_at: m.orders_at,
  orders: {
    sell: [
      { price: 2, quantity: 2 },
      { price: 3, quantity: 8 }
    ],
    buy: [{ price: 1, quantity: 2 }]
  }
};
const tm = {
  ...baroMarket,
  orders: {
    sell: [{ price: 45, quantity: 10 }],
    buy: [
      { price: 20, quantity: 1 },
      { price: 18, quantity: 1 }
    ]
  }
};
const cycle = core.ducatCycle(part, pm, target, tm, 2, null, 10, now);
assert.equal(cycle.parts, 5);
assert.equal(cycle.remainder, 25);
assert.equal(cycle.cost, 13);
assert.equal(cycle.immediate, 38);
assert.equal(cycle.immediateGap, 25);
assert.equal(cycle.immediateNet, 21);
assert.equal(cycle.creditP, 4);
assert.equal(cycle.credits, 400000);
assert.equal(core.ducatCycle(part, pm, target, tm, 2, null, null, now).immediateNet, null);
assert.equal(core.ducatCycle(part, pm, target, tm, 10, null, 0, now).cost, null);
assert.equal(core.ducatCycle(part, pm, target, tm, 10, null, 0, now).immediate, null);
assert.equal(
  core.ducatCycle(part, { ...pm, orders_error: '429' }, target, tm, 1, null, 0, now).cost,
  null
);
assert.equal(
  core.ducatCycle(part, pm, target, { ...tm, orders_error: '429' }, 1, null, 0, now).immediate,
  null
);
assert.equal(
  core.ducatCycle(part, pm, target, { ...tm, stats_error: '429' }, 1, null, 0, now).historical,
  null
);
assert.equal(core.ducatCycle(part, pm, target, tm, 10, 2, 0, now).cost, 46);
assert.equal(core.ducatCycle(part, pm, target, tm, 0, null, 0, now), null);
assert.equal(core.ducatCycle(part, pm, { ducats: 100 }, tm, 1, null, 0, now), null);
assert.equal(core.ducatPart(part, pm, { quantity: 7, reserve: 2 }, 'owned', now).available, 5);
assert.equal(core.ducatPart(part, pm, {}, 'market', now).per100, null); // Orders never substitute for closed trades.
assert.equal(core.ducatPart(part, baroMarket, {}, 'market', now).price, 90);
assert.equal(
  core.ducatPart({ ...part, tags: ['prime', 'set'] }, pm, {}, 'market', now).eligible,
  false
);
assert.equal(core.ducatPart({ ...part, ducats: 0 }, pm, {}, 'market', now).valid, false);
assert.equal(
  core.ducatPart(part, { orders_at: m.orders_at, orders: { sell: [] } }, {}, 'market', now).price,
  null
);
assert.equal(core.ducatPart(part, { ...pm, orders_error: '429' }, {}, 'market', now).valid, false);
assert.equal(core.liquidity({}, now).week, null);
assert.equal(core.liquidity(baroMarket, now).week, 10);
assert.equal(core.liquidity(baroMarket, now).label, '成交偏少');
assert.equal(core.liquidity({ ...baroMarket, stats_error: '429' }, now).tier, -1);
console.log('杜卡德路线：散件资格、保留库存、整件取整、逐档深度、现金与行情失效边界验证通过');

// One trade must use one identified seller, never the sum of unrelated offers.
const bulkMarket = {
  ...pm,
  orders: {
    ...pm.orders,
    sell_offers: [
      { price: 1, quantity: 1, seller: 'cheap', status: 'ingame', name: 'A' },
      { price: 3, quantity: 6, seller: 'bulk', status: 'ingame', name: 'B' },
      { price: 5, quantity: 30, seller: 'deep', status: 'ingame', name: 'C' }
    ]
  }
};
const lot = core.ducatLot(part, bulkMarket, 1, now);
assert.equal(lot.offer.seller, 'bulk');
assert.equal(lot.units, 6);
assert.equal(lot.ducats, 270);
assert.equal(lot.cost, 18);
assert.equal(core.ducatLot(part, pm, 1, now), null); // Legacy anonymous depth is insufficient evidence.
assert.equal(core.ducatLot(part, { ...bulkMarket, orders_error: '429' }, 1, now), null);
assert.equal(
  core.ducatLot(
    part,
    {
      ...bulkMarket,
      orders: {
        sell_offers: [
          { price: 1, quantity: 3, seller: 'a', status: 'ingame' },
          { price: 1, quantity: 3, seller: 'b', status: 'ingame' }
        ]
      }
    },
    1,
    now
  ),
  null
);
const rounded = core.ducatCycle(
  part,
  bulkMarket,
  { ducats: 280, credits: 0 },
  tm,
  1,
  null,
  null,
  now,
  lot
);
assert.equal(rounded.parts, 12);
assert.equal(rounded.remainder, 260);
assert.equal(rounded.trades, 2);
assert.equal(rounded.cost, null); // Seller has only 6: do not extrapolate or borrow from others.
assert.equal(rounded.buyCovered, 6);
const set = { kind: 'component', tags: ['prime', 'set'], ducats: 160 };
const setMarket = {
  ...bulkMarket,
  orders: { sell_offers: [{ price: 20, quantity: 2, seller: 'set', status: 'ingame' }] }
};
const setLot = core.ducatLot(set, setMarket, 3, now);
assert.equal(setLot.units, 2);
assert.equal(setLot.slots, 6);
assert.equal(setLot.ducats, 320);
assert.equal(setLot.cost, 40);
const setCycle = core.ducatCycle(
  set,
  setMarket,
  { ducats: 300, credits: 0 },
  tm,
  1,
  null,
  null,
  now,
  setLot
);
assert.equal(setCycle.parts, 2);
assert.equal(setCycle.trades, 1);
assert.equal(setCycle.cost, 40);
assert.equal(setCycle.remainder, 20);
assert.equal(core.ducatLot(set, setMarket, 7, now), null);
const recipe = {
  ducats: 160,
  slots: 4,
  parts: [
    { slug: 'a', quantity: 2 },
    { slug: 'b', quantity: 2 }
  ]
};
assert.deepEqual(
  core.ducatSet(recipe, [
    { ...part, slug: 'a', ducats: 65 },
    { ...part, slug: 'b', ducats: 15 }
  ]),
  { ducats: 160, slots: 4 }
);
assert.equal(core.ducatSet(recipe, [{ ...part, slug: 'a', ducats: 65 }]), null);
assert.equal(
  core.ducatSet({ ...recipe, ducats: 500 }, [
    { ...part, slug: 'a', ducats: 65 },
    { ...part, slug: 'b', ducats: 15 }
  ]),
  null
);
const statPart = {
  ...pm,
  stats_at: m.stats_at,
  stats: {
    end: '2026-10-20',
    history: [
      { date: '2026-10-19', price: 3, volume: 10 },
      { date: '2026-10-20', price: 6, volume: 30 }
    ]
  }
};
assert.equal(core.ducatPart(part, statPart, {}, 'market', now).price, 5.25);
assert.equal(
  core.ducatPart(part, { ...statPart, stats_error: '429' }, {}, 'owned', now).valid,
  false
);
assert.equal(core.ducatPart(part, statPart, {}, 'owned', now).price, 5.25); // Owned value uses the same statistical basis.
console.log('整批收货：独立卖家、6 槽、整套数量、库存不足、整批取整和成交参考分离验证通过');

assert.equal(
  core.ducatLot(
    set,
    {
      ...setMarket,
      orders: {
        sell_offers: [
          { price: 10, quantity: 1, seller: 'one', status: 'ingame' },
          { price: 11, quantity: 2, seller: 'two', status: 'ingame' }
        ]
      }
    },
    3,
    now
  ).offer.seller,
  'one'
); // A single 160D set now qualifies; do not pay more just to fill six slots.

const bundleRows = [
  {
    slug: 'a',
    name: 'A Prime 蓝图',
    ducats: 45,
    slots: 1,
    market: {
      orders_at: m.orders_at,
      orders: {
        sell_offers: [
          { price: 3, quantity: 3, seller: 'combo', status: 'ingame', name: 'Combo' },
          { price: 3.1, quantity: 6, seller: 'deep', status: 'ingame', name: 'Deep' }
        ]
      }
    }
  },
  {
    slug: 'b',
    name: 'B Prime 枪管',
    ducats: 15,
    slots: 1,
    market: {
      orders_at: m.orders_at,
      orders: {
        sell_offers: [
          { price: 1, quantity: 1, seller: 'combo', status: 'ingame', name: 'Combo' },
          { price: 4, quantity: 1, seller: 'deep', status: 'ingame', name: 'Deep' }
        ]
      }
    }
  }
];
assert.deepEqual(
  core.ducatTrashReference().tiers.map(x => x.per100),
  [100 / 15, 100 / 15, 10]
);
const bundles = core.ducatBundles(bundleRows, 6, 150, now);
assert.equal(bundles[0].seller, 'combo');
assert.equal(bundles[0].ducats, 150);
assert.equal(bundles[0].cost, 10);
assert.equal(bundles[0].entries.length, 2);
assert.equal(bundles[0].slots, 4);
console.log('杜卡德组合：同一卖家多商品、低门槛、垃圾价基准和六槽限制验证通过');

// OCR and relic drops share the same source, freshness and fallback rules.
const meanQuote = core.rewardQuote(m, now);
assert.equal(meanQuote.value, 100);
assert.equal(meanQuote.basis, 'mean30');
assert.equal(meanQuote.at, m.stats_at);
assert.equal(core.rewardQuote({ ...m, stats_error: 'offline' }, now).basis, 'ask');
assert.equal(core.rewardQuote({ ...m, stats: {} }, now).value, 50);
assert.equal(core.rewardQuote({ ...m, orders_error: 'offline' }, now).value, 100);
const oldMean = core.rewardQuote({ ...m, stats_error: 'offline', orders_error: 'offline' }, now);
assert.equal(oldMean.basis, 'mean30');
assert.equal(oldMean.valid, false);
assert.equal(core.rewardQuote({}, now).value, null);
assert.equal(core.rewardQuote({}, now).valid, false);
