// 完工预览摘要（modules/flow/server/production/production-completion.ts）：只读这次完工会用到的记录，无关记录变动不令摘要失效。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Actor, Store } from '../../core/server/index.js';
import type { StockItemBaseView } from '../../operations/shared/index.js';
import { ManualProductionCompletion } from '../server/production/production-completion.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { saveDoc } from '../../../tests/support/receive-fixture.js';

const actor: Actor = pageActor({ id: 'perf-operator', name: '虚构测试操作员', permissions: ['business:edit'] });

function sqlOf<T>(store: Store, run: () => T) {
  const seen: string[] = [],
    prepare = store.db.prepare.bind(store.db);
  store.db.prepare = (sql: string) => {
    seen.push(sql);
    return prepare(sql);
  };
  try {
    return { seen, result: run() };
  } finally {
    store.db.prepare = prepare;
  }
}

function completionWorld() {
  const base = businessBase(actor), { store, ops, flow } = base;
  const customer = base.customer({ name: '虚构完工客户' });
  const product = base.product({ name: '虚构完工纸箱' }),
    other = base.product({ name: '虚构无关纸箱' });
  const order = (p: { id: number }) => base.order(customer, [{ productId: p.id, quantity: 100, unitPriceCents: 100 }], { deliveryDate: '2026-10-30' });
  const supplier = base.supplier({ name: '虚构完工供应商' });
  const board = (name: string) => base.raw({ name }, { quantity: '100', date: '2026-10-01' });
  const buy = (item: StockItemBaseView, customerOrderId: number | null) =>
    ops.savePurchase({ supplierId: supplier.id, customerOrderId, orderDate: '2026-10-01', status: '待订货', lines: [{ ...item, stockItemId: item.id, quantity: '10', unitPrice: '1.2345', priceBasis: 'quantity' }] }, actor);
  const task = (p: { id: number }, o: { id: number }, quantity: string) =>
    saveDoc(flow, 'task', { productId: p.id, quantity, unit: '只', date: '2026-10-02', plannedDate: '2026-10-02', orderIds: [o.id] }, actor);
  const mine = order(product), shared = board('虚构关联纸板');
  buy(shared, mine.id);
  return { store, ops, flow, base, product, other, order, board, buy, task, mine, shared };
}

test('完工预览摘要只看这次完工会读到的记录：无关的单据、库存品、产品、订单变了不用重新预览，相关的变了照样要重新预览', () => {
  const w = completionWorld(), { store, flow } = w,
    completion = new ManualProductionCompletion(store);
  try {
    const first = w.task(w.product, w.mine, '3');
    type Material = { stockId?: number; unit: string; issued: string; returned: string };
    const input = (materials: Material[] = [{ unit: '张', issued: '3', returned: '0' }]) => ({ requestId: randomUUID(), taskIds: [first.id], date: '2026-10-03', operator: '虚构生产人员', allocation: 'shared-proportional' as const, materials });
    const execute = (v: ReturnType<typeof input>, digest: string) => completion.execute({ input: v, previewDigest: digest }, actor);
    let v = input();
    const previewed = sqlOf(store, () => completion.preview(v, actor));
    let p = previewed.result;
    assert.deepEqual(previewed.seen.filter((sql) => /FROM (flow_documents|stock_items|products|orders) ORDER BY id/.test(sql)), []);
    w.base.finished(w.product, { name: '虚构后建成品' });
    assert.throws(() => execute(v, p.previewDigest), /已变化/);
    v = input();
    p = completion.preview(v, actor);
    w.buy(w.board('虚构后加纸板'), w.mine.id);
    assert.throws(() => execute(v, p.previewDigest), /已变化/);
    assert.throws(() => completion.preview(input(), actor), /原料未唯一匹配/);
    v = input([{ stockId: w.shared.id, unit: '张', issued: '3', returned: '0' }]);
    p = completion.preview(v, actor);
    flow.schedule(first.id, { plannedDate: '2026-11-03', expectedVersion: flow.get(first.id).version, requestId: randomUUID() }, actor);
    assert.throws(() => execute(v, p.previewDigest), /已变化/);
    v = input([{ stockId: w.shared.id, unit: '张', issued: '3', returned: '0' }]);
    p = completion.preview(v, actor);
    const others = w.order(w.other);
    w.base.product({ name: '虚构又一个纸箱' });
    const loose = w.board('虚构无关纸板');
    w.base.finished(w.other, { name: '虚构无关成品' });
    w.task(w.other, others, '5');
    w.buy(loose, others.id);
    const done = execute(v, p.previewDigest);
    assert.equal(done.verified, true);
    assert.equal(flow.get(first.id, 'task').completed, '3');
    assert.equal(done.results[0].goodQuantity, '3');
  } finally {
    store.close();
  }
});
