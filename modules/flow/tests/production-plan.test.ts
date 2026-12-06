// 批量“安排生产”的算法（modules/flow/shared/production-plan.ts 的 planProductionForOrders）：订单、任务、成品库存都是手写的虚构数据，不读库。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quantityUnits } from '../../core/shared/index.js';
import { planProductionForOrders } from '../shared/production-plan.js';

test('排产按“只”算，只扣这个产品的成品库存；已有任务在做的不再排', () => {
  const order = { id: 1, number: '虚构单1', status: '已确认', lines: [{ id: 1, productId: 9, productName: '虚构箱', quantity: 1000, remainingQuantity: 1000, unit: '只' }] };
  const items = [
    { kind: 'finished', productId: 9, unit: '只', availableUnits: quantityUnits('300') },
    { kind: 'finished', productId: 10, unit: '只', availableUnits: quantityUnits('50') },
  ];
  const plan = planProductionForOrders([order], [{ tasks: [] }], items);
  assert.equal(plan.groups.length, 1);
  assert.equal(plan.groups[0].unit, '只');
  assert.equal(plan.groups[0].availableUnits, quantityUnits('300'), '只扣这个产品的库存，别的产品不相加');
  assert.equal(plan.groups[0].suggested, '700');
  const working = planProductionForOrders(
    [order],
    [{ tasks: [{ productId: 9, status: 'confirmed', quantity: '1000', completed: '0' }] }],
    items,
  );
  assert.equal(working.groups.length, 0, '已有任务在做，不再排一张');
  assert.match(working.skipped[0].reason, /已有生产任务在做/);
});

