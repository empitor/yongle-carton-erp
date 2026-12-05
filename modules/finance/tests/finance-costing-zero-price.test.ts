// 明确填 0 单价的到货（赠品、样品）：财务事件是“没有金额”、不出凭证，成本计算按 0 成本入库；撤销了冲回也是 0（虚构数据、内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from '../../../tests/finance/finance-costing-fixture.js';

test('2 月 0 单价到货 10 张：2 月能算，入库 10 张 0 元，原材料总账为 0；3 月撤销，不用人填，期末 0 张 0 元', () => {
  const f = fixture();
  try {
    const item = f.raw();
    const free = f.arrive(item, '2026-02-10', { unitPrice: '0.0000' });
    f.cost('2026-02');
    assert.deepEqual(f.costRow('2026-02', item.id), [10000, 0, 0, 0, 10000, 0], '按 0 成本入库，数量照样核对');
    assert.equal(f.gl('1403', '2026-02'), 0);
    f.reverse(free, '2026-03-05');
    f.redReverse('2026-03-05');
    f.cost('2026-03');
    assert.deepEqual(f.costRow('2026-03', item.id), [-10000, 0, 0, 0, 0, 0], '撤销按 0 冲回');
    assert.equal(f.gl('1403', '2026-03'), 0);
  } finally {
    f.s.close();
  }
});

test('0 单价到货和正常到货同月：均价按两批合起来算，领用照这个均价', () => {
  const f = fixture();
  try {
    const item = f.raw();
    f.receive(item, '2026-02-05');
    f.arrive(item, '2026-02-10', { unitPrice: '0.0000' });
    f.cost('2026-02');
    assert.deepEqual(f.costRow('2026-02', item.id), [20000, 10000, 0, 0, 20000, 10000], '20 张共 100 元');
  } finally {
    f.s.close();
  }
});
