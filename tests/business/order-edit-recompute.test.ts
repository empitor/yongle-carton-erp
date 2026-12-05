// 本机管理员改订单（modules/flow/server/rules/sales-order-cascade.ts 的 finishOrderEdit）只按需重算这张订单的进度，
// 不全库重算到货数、库存结余和订单合计：改明细数量、删掉有出库的明细、拆开生产任务、订单换客户挪送货单、整张送货单被删，
// 这几种改完再全库重算一遍一行都不变；改一张订单发出的语句不随无关库存品的多少涨。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
// 删除引擎要各模块登记的删除规则
import '../../modules/import/server/index.js';
import type { Store } from '../../modules/core/server/index.js';
import { customerSchema } from '../../modules/sales/shared/index.js';
import { salesWrites } from '../support/sales-writes.js';
import { splitDeliveryFixture } from '../support/maintenance-fixture.js';
import { orderOf } from '../support/flow-fixture.js';
import { readsOf } from '../support/sql-reads.js';

/** 全库重算会改的表（库存品、流水结余、采购单和已到货、订单合计），整张按写入顺序读出来 */
const TABLES = ['stock_items', 'stock_movements', 'purchases', 'purchase_lines', 'orders', 'order_lines'];
const snapshot = (store: Store) =>
  Object.fromEntries(TABLES.map((t) => [t, store.db.prepare('SELECT * FROM ' + t + ' ORDER BY rowid').all().map((r) => ({ ...r }))]));

/** 全库重算的三句：逐个库存品重排流水结余、读全部采购明细的已到货、整表改订单合计 */
const wholeRecompute = (sql: string) =>
  sql === 'SELECT id,name FROM stock_items' ||
  sql === 'SELECT id,purchase_id,received_units FROM purchase_lines ORDER BY id' ||
  sql.startsWith('UPDATE orders SET total_cents=(SELECT');

test('改订单的几种连带改完，再全库重算一遍到货数、库存结余和订单合计，一行都不变', () => {
  const f = splitDeliveryFixture();
  try {
    const lines = (id: number) => orderOf(f.store, id).lines;
    /** 改完一张订单再全库重算一遍（原来改订单时顺带做的那一遍）：一行都不变 */
    const unchangedByRecompute = (what: string) => {
      const after = snapshot(f.store);
      f.flow.recomputeAfterMaintenance([]);
      assert.deepEqual(snapshot(f.store), after, what);
    };

    // 改明细数量（已出库一部分）：订单合计跟着变
    const a = f.order([100, 60]);
    f.ship([{ order: a, quantity: '50' }]);
    f.editOrder(a.id, { lines: [{ ...lines(a.id)[0], quantity: 120 }, lines(a.id)[1]] });
    assert.equal(orderOf(f.store, a.id).totalCents, 18000);
    unchangedByRecompute('改明细数量');

    // 删掉有出库的明细：合送的送货单去掉这一行，那行的出库留成“系统维护”流水
    const b = f.order([100, 60]);
    f.ship([{ order: b }, { order: b, line: 1, quantity: '60' }]);
    f.editOrder(b.id, { lines: [lines(b.id)[0]] });
    unchangedByRecompute('删掉有出库的明细');

    // 拆开生产任务：订单里没这种产品了，挂着两张订单的任务不再关联它
    const second = f.base.product({ name: '虚构纸箱二' });
    const c = f.base.order(f.customer, [f.base.line(f.product, 100), f.base.line(second, 50)]),
      d = f.base.order(f.customer, [f.base.line(second, 50)]);
    const task = f.flow.save('task', { date: '2026-10-27', productId: second.id, quantity: '100', unit: '只', orderIds: [c.id, d.id] }, f.who);
    f.editOrder(c.id, { lines: [lines(c.id)[0]] });
    assert.deepEqual(f.flow.get(task.id, 'task').orderIds, [d.id]);
    unchangedByRecompute('拆开生产任务');

    // 订单换客户：只送它的送货单整张改客户，和别的订单合送的拆到新送货单上（出库流水改挂）
    const e = f.order([100]),
      g = f.order([100]);
    f.ship([{ order: e, quantity: '50' }, { order: g }]);
    f.ship([{ order: e, quantity: '20' }]);
    const other = salesWrites(f.store).createCustomer(customerSchema.parse({ name: '虚构新客户' }));
    f.editOrder(e.id, { customerId: other.id });
    assert.equal(f.deliveries().filter((x) => x.customerId === other.id).length, 2);
    unchangedByRecompute('订单换客户挪送货单');

    // 整张送货单被删：只送删掉那一行的送货单由删除引擎整张删（库存不动）
    const h = f.order([100, 60]);
    const whole = f.ship([{ order: h, line: 1, quantity: '60' }]);
    f.editOrder(h.id, { lines: [lines(h.id)[0]] });
    assert.equal(f.deliveries().some((x) => x.id === whole.id), false);
    unchangedByRecompute('整张送货单被删');
  } finally {
    f.store.close();
  }
});

test('改一张订单不全库重算：3 个和 30 个无关库存品发出的语句一样多，不逐个重排库存品、不读全部采购明细、不整表改订单合计', () => {
  const counts = [3, 30].map((n) => {
    const f = splitDeliveryFixture();
    try {
      for (let i = 0; i < n; i++) f.base.raw({ name: '虚构无关纸板' + i }, { quantity: '10', date: '2026-10-01' });
      const a = f.order([100, 60]);
      f.ship([{ order: a }, { order: a, line: 1, quantity: '60' }]);
      const [kept] = orderOf(f.store, a.id).lines;
      const seen = readsOf(f.store, () => f.editOrder(a.id, { lines: [{ ...kept, quantity: 120 }] })).seen;
      assert.equal(orderOf(f.store, a.id).totalCents, 12000);
      assert.deepEqual(seen.filter(wholeRecompute), []);
      return seen.length;
    } finally {
      f.store.close();
    }
  });
  assert.equal(counts[0], counts[1], '3 个和 30 个无关库存品：' + JSON.stringify(counts));
});
