// 单张补税率里点“填成无税 / 不开票”的行，和批量补一样记成无税（taxSource 的 no_tax）；钱的算法不变（虚构数据、内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maker } from './finance-fixture.js';
import { flowFinance } from './finance-flow-fixture.js';
import { FinanceEventHandling } from '../server/events/event-handling.js';
import { readSnapshot } from '../server/events/source-snapshot.js';
import { documentMoney } from '../server/base/amounts.js';

/** 一张送货单送两张没写税率的订单：补扫后资料待补，两行各有精确金额 */
async function twoLinePending() {
  const t = await flowFinance();
  const sent = t.deliver('10', [t.f.order(100), t.f.order(100)]);
  t.sync();
  const e = t.current(sent.id);
  assert.equal(e.status, 'info_pending');
  const lines = readSnapshot(e).financialLines ?? [];
  assert.equal(lines.length, 2);
  return { t, e, exact: lines.map((l) => l.exact) };
}

test('单张补税率：标了无税的行记 no_tax、由服务端填成 0 未税，没标的行记 manual；金额和直接交 0、未税一样', async () => {
  const { t, e, exact } = await twoLinePending();
  try {
    const handling = new FinanceEventHandling(t.f.store);
    handling.resolve(maker, e.id, {
      version: Number(e.version),
      requestId: 'single-no-tax',
      lines: [
        { exact: exact[0], rate: '13', mode: '含税' },
        { exact: exact[1], rate: '13', mode: '未税' },
      ],
      noTax: [true, false],
    });
    const snapshot = readSnapshot(t.current(Number(e.id)));
    assert.deepEqual(snapshot.taxSource, [
      { rate: 'no_tax', mode: 'no_tax' },
      { rate: 'manual', mode: 'manual' },
    ]);
    const expected = [
      { exact: exact[0], rate: '0', mode: '未税' as const },
      { exact: exact[1], rate: '13', mode: '未税' as const },
    ];
    assert.deepEqual(snapshot.financialLines, expected, '标了无税的行按 0、未税记');
    assert.deepEqual(snapshot.money, documentMoney(expected), '钱和不带标记交 0、未税一样算');
  } finally {
    t.f.store.close();
  }
});

test('单张补税率：无税标记的个数和明细行数对不上就拒收，事件不动', async () => {
  const { t, e, exact } = await twoLinePending();
  try {
    const handling = new FinanceEventHandling(t.f.store);
    const lines = exact.map((x) => ({ exact: x, rate: '0', mode: '未税' }));
    assert.throws(
      () => handling.resolve(maker, e.id, { version: Number(e.version), requestId: 'short', lines, noTax: [true] }),
      /无税标记/,
    );
    assert.equal(t.current(Number(e.id)).status, 'info_pending');
  } finally {
    t.f.store.close();
  }
});
