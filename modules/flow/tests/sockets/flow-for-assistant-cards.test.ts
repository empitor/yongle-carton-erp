// 插座 flowForAssistant 的卡片和读法：更正卡片上原单那几行，还没核对的单据（删除要不要密码），库存一致性核对（系统体检）。
// 重写单据流转时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowForAssistant } from '../../server/index.js';
import { clerk, flowFixture } from '../../../../tests/support/flow-fixture.js';
import { planFlow } from './flow-for-assistant-run.js';

test('还没核对的单据：按种类给编号，核对过的不算；不给种类是全部种类', () => {
  const f = flowFixture();
  try {
    const arrival = f.draft('arrival', { supplierId: f.supplier.id, reference: '虚构草稿', lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '5' }] });
    const checked = f.arrive('虚构已核对', '3');
    assert.deepEqual(flowForAssistant.draftIds(f.store, 'arrival'), [arrival.id]);
    assert.deepEqual(flowForAssistant.draftIds(f.store, 'delivery'), []);
    assert.deepEqual(flowForAssistant.draftIds(f.store), [arrival.id]);
    assert.equal(flowForAssistant.draftIds(f.store).includes(checked.id), false);
  } finally {
    f.store.close();
  }
});

test('库存一致性核对：干净的库里每项都是空的', () => {
  const f = flowFixture();
  try {
    f.arrive('虚构到货', '30');
    assert.deepEqual(flowForAssistant.inventoryConsistency(f.store), {
      reversedNotZero: [], pendingWithMovements: [], effectiveWithReversals: [], orphanMovements: [], ledgerMismatches: [],
      receivedMismatches: [], taskProgressMismatches: [], unfinished: [], unreadableDocuments: [],
    });
  } finally {
    f.store.close();
  }
});

test('更正卡片：送货更正逐行写更正前后，别的方案是 null', () => {
  const f = flowFixture();
  try {
    f.stockIn('100');
    const order = f.order(30);
    const delivery = f.confirm('delivery', {
      customerId: f.customer.id,
      lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id, quantity: '30' }],
    });
    const { plan } = planFlow(f.store, clerk, 'delivery.correct', {
      id: delivery.id, expectedVersion: delivery.version, reason: '虚构点错', lines: [{ index: 0, quantity: '20' }],
    });
    const lines = flowForAssistant.correctionCardLines(plan);
    assert.ok(lines?.some((l) => l.label === '第 1 行' && l.value.includes('30') && l.value.includes('20')), JSON.stringify(lines));
    const reversal = planFlow(f.store, clerk, 'flow.propose_reversal', { id: delivery.id, reason: '虚构' }).plan;
    assert.equal(flowForAssistant.correctionCardLines(reversal), null);
  } finally {
    f.store.close();
  }
});
