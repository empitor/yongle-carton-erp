// 仓库页“可发货”分配算法（modules/flow/web/ReadyToShip.tsx）：按交期先后分配同一份可用量，不超可用，未勾选的不占用；
// 已排在待送货单上的数不再算待发。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allocateShipments, shippable } from '../web/ReadyToShip.js';
import { pendingByOrderLine } from '../shared/index.js';

test('仓库页“可发货”勾选的几行：和按订单安排送货同一个算法，按交期先后分同一份可用量，合计不超过可用；没勾的不占', () => {
  const line = (id: number, productId: number, remainingQuantity: number) => ({ id, productId, productName: '虚构箱' + productId, quantity: remainingQuantity, remainingQuantity, unit: '只' });
  const order = (id: number, deliveryDate: string, lines: ReturnType<typeof line>[]) => ({ id, number: 'DD-' + id, customerId: 1, status: '已确认', deliveryDate, lines });
  const orders = [order(1, '2026-11-01', [line(11, 1, 80)]), order(2, '2026-11-02', [line(21, 1, 50)]), order(3, '2026-11-03', [line(31, 1, 10)]), order(4, '2026-11-04', [line(41, 2, 30)])];
  const items = [
    { id: 7, productId: 1, availableUnits: 100000 },
    { id: 8, productId: 2, availableUnits: 20000 },
  ];
  const none = new Map<number, number>();
  const first = allocateShipments(orders, items, ['1:11', '2:21', '4:41'], none);
  assert.deepEqual(Object.fromEntries(first.allocated), { '1:11': 80000, '2:21': 20000, '4:41': 20000 });
  assert.deepEqual([first.left.get(7), first.left.get(8)], [0, 0]);
  // 用尽后再勾也分不到；取消前面的行，余量给后面的行，和勾的先后无关
  assert.equal(allocateShipments(orders, items, ['1:11', '2:21', '3:31'], none).allocated.has('3:31'), false);
  const later = allocateShipments(orders, items, ['3:31', '2:21'], none);
  assert.deepEqual(Object.fromEntries(later.allocated), { '2:21': 50000, '3:31': 10000 });
  assert.equal(later.left.get(7), 40000);
});

test('仓库页“可发货”扣掉已排在待送货单上的数：全排上的明细不列，列出的待发和本次数量只算还没排的', () => {
  const line = (id: number, remainingQuantity: number) => ({ id, productId: 1, productName: '虚构箱', quantity: remainingQuantity, remainingQuantity, unit: '只', deliveryDate: '' });
  const order = (id: number, lines: ReturnType<typeof line>[]) => ({ id, number: 'DD-' + id, customerId: 1, customerName: '虚构客户', status: '已确认', deliveryDate: '2026-11-0' + id, lines });
  const orders = [order(1, [line(11, 80)]), order(2, [line(21, 50)])];
  const items = [{ id: 7, productId: 1, availableUnits: 100000 }];
  // 订单 1 的 80 只全在待送货单上，订单 2 有 30 只在待送货单上
  const deliveries = [
    { status: 'draft', lines: [{ orderId: 1, orderLineId: 11, quantity: '80' }, { orderId: 2, orderLineId: 21, quantity: '30' }] },
    // 已出库、已归档的不算待送货
    { status: 'confirmed', lines: [{ orderId: 2, orderLineId: 21, quantity: '20' }] },
    { status: 'draft', archived: true, lines: [{ orderId: 2, orderLineId: 21, quantity: '20' }] },
  ];
  const pending = pendingByOrderLine(deliveries);
  const rows = shippable(orders, items, pending);
  assert.deepEqual(rows.map((r) => [r.key, r.remaining]), [['2:21', '20']]);
  const picked = allocateShipments(orders, items, ['1:11', '2:21'], pending);
  assert.deepEqual(Object.fromEntries(picked.allocated), { '2:21': 20000 });
  assert.equal(picked.left.get(7), 80000);
});
