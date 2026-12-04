// 订料进度查询（materialByOrder）：没关联采购的订单不在结果里，关联后按采购状态汇总。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { materialByOrder } from '../server/ledger/material-progress.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';

test('materialByOrder：没关联采购的订单不在结果里，关联待订货采购后返回对应进度', () => {
  const base = businessBase(actor),
    { store, ops } = base;
  try {
    const customer = base.customer({ name: '虚构订料客户' });
    const product = base.product({ name: '虚构订料纸箱' });
    const order = base.order(customer, [{ productId: product.id, quantity: 100, unitPriceCents: 100 }]);
    assert.equal(materialByOrder(store.db, [order.id]).has(order.id), false, '没关联采购的订单不在结果里');

    const supplier = base.supplier({ name: '虚构订料供应商' });
    const raw = base.raw({ name: '虚构订料纸板' });
    ops.savePurchase(
      {
        supplierId: supplier.id,
        customerOrderId: order.id,
        orderDate: '2026-10-01',
        status: '待订货',
        lines: [{ ...raw, stockItemId: raw.id, quantity: '50', unitPrice: '1', priceBasis: 'quantity' }],
      },
      actor,
    );
    assert.equal(materialByOrder(store.db, [order.id]).get(order.id), 'pending');
  } finally {
    store.close();
  }
});
