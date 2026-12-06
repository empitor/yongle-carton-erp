// 按库存排送货（modules/flow/shared/warehouse-delivery.ts）、送货单里同一库存品的合计（modules/flow/web/delivery-stock.ts）与领用净量计算（modules/flow/web/quantity.ts）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trackOrders } from '../../sales/tests/sales-support-fixture.js';
import { deliveryBlockers, deliveryCandidates } from '../shared/index.js';
import { planStockDelivery } from '../shared/warehouse-delivery.js';
import { selectedStockUnits } from '../web/delivery-stock.js';
import { netQuantity } from '../web/quantity.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { operationsForFlow } from '../../operations/server/index.js';

test('订单没写单位就是“只”：读出来是只，直接能排送货、能确认发货', () => {
  const base = businessBase(actor),
    { store, flow } = base;
  try {
    const customer = base.customer({ name: '虚构测试客户' });
    const product = base.product({ name: '虚构纸箱A-300x200x150', length: 300, width: 200, height: 150, dimensionUnit: 'mm', material: '虚构三层瓦楞纸板', flute: 'B楞' });
    const order = base.order(
      customer,
      [{ productId: product.id, productName: product.name, specification: '虚构纸箱A-300x200x150', quantity: 1000, unitPriceCents: 350, notes: '' }],
      { orderDate: '2026-11-09', deliveryDate: '2026-11-20', notes: '', costs: null },
    );
    const stock = base.finished(
      product,
      { name: product.name, specification: '300 × 200 × 150 mm / 虚构三层瓦楞纸板 / B楞' },
      { quantity: '1000', date: '2026-11-09' },
    );
    const item = () => operationsForFlow.stock(flow.store).views.items(true, stock.id)[0];
    assert.equal(salesWrites(store).order(order.id)?.lines[0].unit, '只', '老订单没写单位按“只”读');
    assert.equal(deliveryCandidates(item(), customer.id, trackOrders(store, salesWrites(store).orders())).length, 1);
    assert.equal(deliveryBlockers(item(), trackOrders(store, salesWrites(store).orders())).length, 0, '不再报“没写单位”');
    const [plan] = planStockDelivery([item()], trackOrders(store, salesWrites(store).orders()), customer.id);
    assert.deepEqual(plan.lines.map((l) => l.quantity), ['1000']);
    const draft = flow.save('delivery', { date: '2026-11-10', plannedDate: '2026-11-10', customerId: customer.id, address: '', contact: '', phone: '', lines: plan.lines, notes: '' }, actor);
    const done = base.check(draft);
    assert.equal(done.status, 'confirmed');
    assert.equal(item().balanceUnits, 0);
  } finally {
    store.close();
  }
});

test('送货单里选的同一个库存品按数量合计；数量写错的算不出', () => {
  assert.equal(selectedStockUnits([{ stockId: 1, quantity: '1.5' }, { stockId: 1, quantity: '2' }], 1), 3500);
  assert.equal(selectedStockUnits([{ stockId: 1, quantity: 'abc' }], 1), null);
});

test('领用减退料：直接调用', () => {
  assert.equal(netQuantity('10', '2.5'), '7.5');
  assert.equal(netQuantity('x', '1'), '—');
});
