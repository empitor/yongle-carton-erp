// 单据页订单下拉的读法（modules/sales/server/record-lists.ts）：下拉只读订单列表“待处理”（没发完、没取消的）；
// 补送已发完的订单按单号（品名）在这个客户的订单里搜、限条数；单据挂着的订单按编号读得到。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderList } from '../server/record-lists.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { trackedOrder } from '../server/tracked-orders.js';

const actor = pageActor({ id: 'fictional-lookup-user', name: '虚构下拉操作员', permissions: ['business:edit'], role: 'admin' as const });
const ids = (rows: { id: number }[]) => rows.map((r) => r.id).sort((a, b) => a - b);

function orders() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构下拉客户' }),
    other = base.customer({ name: '虚构别家客户' }),
    product = base.product({ name: '虚构补送纸箱' });
  const line = () => [base.line(product, 100)];
  return {
    base,
    customer,
    open: base.order(customer, line()),
    waiting: base.order(customer, line(), { status: '待确认' }),
    shipped: [1, 2, 3].map(() => base.order(customer, line(), { status: '已发货' })),
    cancelled: base.order(customer, line(), { status: '已取消' }),
    elsewhere: base.order(other, line(), { status: '已发货' }),
  };
}

test('订单下拉只读待处理的：已发货、已取消的不在里面', () => {
  const o = orders();
  try {
    const pending = orderList(o.base.store, { view: 'pending' }, false);
    assert.ok(Array.isArray(pending));
    assert.deepEqual(ids(pending), ids([o.open, o.waiting]));
  } finally {
    o.base.store.close();
  }
});

test('补送按单号搜：这个客户已发完的订单搜得到，别家的不混进来，只回限定的条数；挂着的订单按编号读得到', () => {
  const o = orders();
  try {
    const find = (q: string, pageSize: number) => {
      const found = orderList(
        o.base.store,
        { withMetrics: '1', customerId: String(o.customer.id), q, page: '1', pageSize: String(pageSize), sort: 'recent' },
        false,
      );
      assert.ok(!Array.isArray(found), '带 withMetrics 是分页结果');
      return found.rows;
    };
    const target = o.shipped[1];
    assert.deepEqual(ids(find(target.number, 20)), [target.id]);
    // 品名也能搜，只在这个客户的订单里找
    const byName = find('虚构补送纸箱', 20);
    assert.ok(!byName.some((r) => r.id === o.elsewhere.id));
    assert.ok(o.shipped.every((s) => byName.some((r) => r.id === s.id)));
    assert.equal(find('虚构补送纸箱', 2).length, 2, '只回限定的条数');
    assert.equal(trackedOrder(o.base.store, target.id, false)?.status, '已发货');
  } finally {
    o.base.store.close();
  }
});
