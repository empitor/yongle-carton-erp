// 插座 flowForAssistant 的筛选和卡片：助手按状态筛单据用的两个比法，更正卡片上原单那几行。
// 重写单据流转时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowForAssistant } from '../../server/index.js';
import { clerk, flowFixture } from '../../../../tests/support/flow-fixture.js';
import { planFlow } from './flow-for-assistant-run.js';

test('按界面叫法筛状态：对上的算、对不上的不算，没给状态都算', () => {
  const { matchesFlowStatus } = flowForAssistant;
  assert.equal(matchesFlowStatus({ status: 'confirmed' }, 'arrival', '已入库'), true);
  assert.equal(matchesFlowStatus({ status: 'confirmed' }, 'arrival', '已撤销'), false);
  assert.equal(matchesFlowStatus({ status: 'reversed' }, 'production', ''), true);
});

test('人说的旧叫法按存的状态认，不是旧叫法的是 undefined', () => {
  const { matchesFlowSaying } = flowForAssistant;
  assert.equal(matchesFlowSaying({ status: 'confirmed' }, 'arrival', '已确认收货'), true);
  assert.equal(matchesFlowSaying({ status: 'confirmed' }, 'production', '已确认收货'), false);
  assert.equal(matchesFlowSaying({ status: 'confirmed' }, 'arrival', '已入库'), undefined);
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
