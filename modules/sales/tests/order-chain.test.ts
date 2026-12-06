// 订单的履约链（modules/sales/web/order-chain.ts）：只按状态、发货和纸板到货进度表达，逾期标在卡住的环节。全部是虚构数据。
import assert from 'node:assert/strict';
import test from 'node:test';
import { orderChain } from '../web/order-chain.js';

test('履约链按事实表达进度，逾期标在卡住的环节，没有依据的环节不算完成', () => {
  const states = (o: Parameters<typeof orderChain>[0]) => Object.fromEntries(orderChain(o, '2026-11-05').map((n) => [n.key, n.state]));
  assert.deepEqual(states({ status: '待确认', deliveryDate: '2026-01-01' }), { order: 'active', material: 'na', production: 'todo', delivery: 'todo' });
  assert.equal(states({ status: '已确认', deliveryDate: '2026-12-01' }).production, 'todo');
  assert.equal(states({ status: '已确认', deliveryDate: '2026-11-01' }).production, 'blocked');
  assert.equal(states({ status: '生产中', deliveryDate: '2026-12-01' }).production, 'active');
  const shipping = states({ status: '待发货', deliveryDate: '2026-11-01', shippingProgress: '部分发货' });
  assert.deepEqual([shipping.production, shipping.delivery], ['done', 'blocked']);
  assert.equal(states({ status: '已发货', deliveryDate: '2026-11-01', shippingProgress: '已发完' }).delivery, 'done');
  assert.equal(states({ status: '已取消', deliveryDate: '2026-11-01' }).production, 'na');
  assert.equal(states({ status: '已确认', deliveryDate: '2026-12-01', materialProgress: 'partial' }).material, 'active');
});
