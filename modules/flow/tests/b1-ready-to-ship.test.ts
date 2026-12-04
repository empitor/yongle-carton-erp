// 仓库页“可发货”分配算法（modules/flow/web/ReadyToShip.tsx）：按交期先后分配同一份可用量，不超可用，未勾选的不占用。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allocateShipments } from '../web/ReadyToShip.js';

test('仓库页“可发货”勾选的几行：和按订单安排送货同一个算法，按交期先后分同一份可用量，合计不超过可用；没勾的不占', () => {
  const line = (id: number, productId: number, remainingQuantity: number) => ({ id, productId, productName: '虚构箱' + productId, quantity: remainingQuantity, remainingQuantity, unit: '只' });
  const order = (id: number, deliveryDate: string, lines: ReturnType<typeof line>[]) => ({ id, number: 'DD-' + id, customerId: 1, status: '已确认', deliveryDate, lines });
  const orders = [order(1, '2026-11-01', [line(11, 1, 80)]), order(2, '2026-11-02', [line(21, 1, 50)]), order(3, '2026-11-03', [line(31, 1, 10)]), order(4, '2026-11-04', [line(41, 2, 30)])];
  const items = [
    { id: 7, productId: 1, availableUnits: 100000 },
    { id: 8, productId: 2, availableUnits: 20000 },
  ];
  const first = allocateShipments(orders, items, ['1:11', '2:21', '4:41']);
  assert.deepEqual(Object.fromEntries(first.allocated), { '1:11': 80000, '2:21': 20000, '4:41': 20000 });
  assert.deepEqual([first.left.get(7), first.left.get(8)], [0, 0]);
  // 用尽后再勾也分不到；取消前面的行，余量给后面的行，和勾的先后无关
  assert.equal(allocateShipments(orders, items, ['1:11', '2:21', '3:31']).allocated.has('3:31'), false);
  const later = allocateShipments(orders, items, ['3:31', '2:21']);
  assert.deepEqual(Object.fromEntries(later.allocated), { '2:21': 50000, '3:31': 10000 });
  assert.equal(later.left.get(7), 40000);
});
