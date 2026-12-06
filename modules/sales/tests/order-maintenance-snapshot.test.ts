// 本机管理员改订单什么时候拍整库快照（modules/sales/server/save-order.ts 的 saveMaintenanceOrder）：
// 只在这次改单会连带删掉或改动送货单、生产任务时，改之前拍（单据流转的 planOrderEdit 算，执行也照它）；
// 只改备注、数量这些不碰单据的不拍。拍了的快照照恢复的做法（拿它换掉业务库文件）打开，改之前的订单和单据都在。
// 文件库放临时目录、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, type Actor } from '../../core/server/index.js';
import { sales } from '../server/index.js';
import { orderSchema } from '../shared/index.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { FlowService } from '../../flow/server/index.js';
import { fixture } from '../../../tests/support/maintenance-fixture.js';

/** 临时目录里的文件库和本机管理员的那套档案；snapshots() 是拍下的快照文件 */
function fileFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'erp-order-snapshot-'));
  const f = fixture(new Store(join(dir, 'erp.sqlite')));
  const folder = join(dir, 'snapshots');
  return {
    f,
    dir,
    snapshots: () => (existsSync(folder) ? readdirSync(folder).sort().map((n) => join(folder, n)) : []),
    close() {
      f.store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
type F = ReturnType<typeof fixture>;
/** 一张两行的订单（同一个产品，100 只、50 只） */
const twoLines = (f: F) =>
  salesWrites(f.store).saveOrder(
    orderSchema.parse({
      customerId: f.customer.id, orderDate: '2026-10-01', deliveryDate: '2026-10-30', status: '已确认',
      lines: [100, 50].map((quantity) => ({ productId: f.product.id, quantity, unitPriceCents: 100 })),
    }),
  );
/** 待送货单：送这张订单第 line 行 10 只 */
const pending = (f: F, order: ReturnType<typeof twoLines>, line: number) =>
  f.flow.save(
    'delivery',
    { date: '2026-10-27', customerId: order.customerId, lines: [{ orderId: order.id, orderLineId: order.lines[line].id, stockId: f.finished.id, quantity: '10' }] },
    f.who,
  );
/** 本机管理员在页面上改订单（整张交回，补丁盖在现在的订单上） */
function edit(f: F, id: number, patch: Record<string, unknown>, who: Actor = f.who) {
  const current = sales.records(f.store).order(id);
  assert.ok(current, '有这张订单');
  return sales.save(
    f.store,
    { entity: 'orders', action: 'update', id, input: { ...current, ...patch } },
    { source: 'manual-ui', operatorId: who.id, superAdminMode: true, actor: who },
  );
}
/** 库里有没有这张送货单（含已归档的） */
const hasDelivery = (store: Store, id: number) => new FlowService(store).list('delivery', true, undefined, [id]).length > 0;

test('改订单不连带单据（改备注、改数量，送货单照旧挂着）：不拍快照', () => {
  const t = fileFixture();
  try {
    const order = twoLines(t.f),
      delivery = pending(t.f, order, 0);
    const lines = order.lines.map((l, i) => ({ ...l, quantity: i ? 60 : 120 }));
    edit(t.f, order.id, { notes: '虚构备注', lines });
    assert.equal(sales.records(t.f.store).order(order.id)?.notes, '虚构备注');
    assert.ok(hasDelivery(t.f.store, delivery.id), '送货单没动');
    assert.deepEqual(t.snapshots(), []);
  } finally {
    t.close();
  }
});

test('改订单删掉一行、只送这一行的送货单整张删掉：改之前拍一份快照，拿它恢复后订单两行、送货单都在', () => {
  const t = fileFixture();
  try {
    const order = twoLines(t.f),
      dropped = pending(t.f, order, 1);
    edit(t.f, order.id, { lines: [order.lines[0]] });
    assert.equal(hasDelivery(t.f.store, dropped.id), false, '送货单跟着删掉了');
    const [snapshot, ...more] = t.snapshots();
    assert.ok(snapshot, '拍了快照');
    assert.equal(more.length, 0, '只拍一份');
    // 照恢复的做法：拿快照换掉业务库文件再打开
    const restoredFile = join(t.dir, 'restored.sqlite');
    copyFileSync(snapshot, restoredFile);
    const restored = new Store(restoredFile);
    try {
      assert.equal(sales.records(restored).order(order.id)?.lines.length, 2);
      assert.ok(hasDelivery(restored, dropped.id), '恢复出来的库里送货单还在');
    } finally {
      restored.close();
    }
  } finally {
    t.close();
  }
});

test('改订单去掉一种产品、只有生产任务挂着它（没有送货单）：也是改之前拍一份，任务不再挂这张订单', () => {
  const t = fileFixture();
  try {
    const other = t.f.base.product({ name: '虚构二号箱', customerId: t.f.customer.id });
    const order = t.f.base.order(t.f.customer, [t.f.base.line(t.f.product, 100), t.f.base.line(other, 50)]);
    const task = t.f.flow.save('task', { date: '2026-10-27', productId: other.id, quantity: '50', unit: '只', orderIds: [order.id] }, t.f.who);
    const current = sales.records(t.f.store).order(order.id);
    assert.ok(current);
    edit(t.f, order.id, { lines: [current.lines[0]] });
    assert.deepEqual(t.f.flow.get(task.id, 'task').orderIds, []);
    assert.equal(t.snapshots().length, 1);
  } finally {
    t.close();
  }
});

test('改订单删掉一行、送货单还送着别的行（只拿走这一行，不整张删）：也是改之前拍一份', () => {
  const t = fileFixture();
  try {
    const order = twoLines(t.f);
    const both = t.f.flow.save(
      'delivery',
      {
        date: '2026-10-27',
        customerId: order.customerId,
        lines: order.lines.map((l) => ({ orderId: order.id, orderLineId: l.id, stockId: t.f.finished.id, quantity: '10' })),
      },
      t.f.who,
    );
    edit(t.f, order.id, { lines: [order.lines[0]] });
    assert.equal(t.f.flow.get(both.id, 'delivery').lines.length, 1, '送货单只剩送第一行的');
    assert.equal(t.snapshots().length, 1);
  } finally {
    t.close();
  }
});

test('改订单换客户、送货单要跟着搬：也是改之前拍一份', () => {
  const t = fileFixture();
  try {
    const order = twoLines(t.f);
    pending(t.f, order, 0);
    const other = t.f.base.customer({ name: '虚构另一家客户' });
    edit(t.f, order.id, { customerId: other.id });
    assert.equal(sales.records(t.f.store).order(order.id)?.customerId, other.id);
    assert.equal(t.snapshots().length, 1);
  } finally {
    t.close();
  }
});
