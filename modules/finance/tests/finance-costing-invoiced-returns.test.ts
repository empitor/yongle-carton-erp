// 已到票后才退的货等红票：同一种料同月又有未到票退货或撤销到货、数量到 0 时，等红票的余额留着，不连带结清
// （全部是虚构数据，只用内存库）。只有一种退货的情形见 tests/finance/finance-costing-adjust.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';

type Costing = ReturnType<typeof fixture>;

/**
 * 同一种纸板 2 月到两批各 10 张：A 批每张 10 元、2 月到票 100 元；B 批每张 12 元、没到票。2 月算好成本（20 张 220 元），
 * 3 月 8 日 A 批全退（已到票，只扣数量、等红票）
 */
function invoicedReturned(f: Costing) {
  const item = f.raw();
  const a = f.receive(item, '2026-02-05', '10.0000');
  const b = f.receive(item, '2026-02-06', '12.0000');
  const blue = f.blue('BLUE-A', '2026-02-10', [[a.payable, 10000]]);
  f.postDrafts();
  f.cost('2026-02');
  f.returnGoods(a.received.id, '2026-03-08', '10');
  return { item, a, b, blue };
}

/** 4 月 A 批的红票（100 元，冲原材料）到了，算 4 月：数量、金额都归 0，两个月主营业务成本都不动 */
function redArrives(f: Costing, item: { id: number }, blue: { id: unknown }) {
  f.red('RED-A', '2026-04-02', blue.id, -10000, '1403');
  f.postDrafts();
  f.cost('2026-04');
  assert.deepEqual([f.row('2026-04', item.id).endQty, f.row('2026-04', item.id).endCents], [0, 0]);
  assert.equal(f.gl('1403', '2026-04'), 0);
  for (const period of ['2026-03', '2026-04']) assert.equal(f.gl('5401', period), 0, period);
}

test('同月 A 批到票后全退、B 批未到票全退：数量 0，A 等红票的 100 元留着不转主营业务成本；红票到了归 0', () => {
  const f = fixture();
  try {
    const { item, b, blue } = invoicedReturned(f);
    f.returnGoods(b.received.id, '2026-03-09', '10');
    f.redReverse('2026-03-09');
    f.cost('2026-03');
    assert.deepEqual([f.row('2026-03', item.id).endQty, f.row('2026-03', item.id).endCents], [0, 10000]);
    assert.deepEqual(f.details('2026-03').residuals, [], 'B 批按暂估 120 元退，剩下的正好是 A 等红票的');
    assert.equal(f.gl('1403', '2026-03'), 10000);
    redArrives(f, item, blue);
    assert.deepEqual(f.costing.stale(maker, '2026-03'), { stale: false, reason: null });
  } finally {
    f.s.close();
  }
});

test('同月 A 批到票后全退、撤销 B 批到货：数量 0，A 等红票的 100 元留着；红票到了归 0', () => {
  const f = fixture();
  try {
    const { item, b, blue } = invoicedReturned(f);
    f.reverse(b.received, '2026-03-09');
    f.redReverse('2026-03-09');
    f.cost('2026-03');
    assert.deepEqual([f.row('2026-03', item.id).endQty, f.row('2026-03', item.id).endCents], [0, 10000]);
    assert.deepEqual(f.details('2026-03').residuals, []);
    redArrives(f, item, blue);
  } finally {
    f.s.close();
  }
});
