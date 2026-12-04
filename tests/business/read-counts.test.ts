// 读取只读用到的记录：跨模块按编号读、语句条数不随数据量增长。单表索引执行计划已归入各自表主人测试。
import { sales, trackedOrder, trackOrders } from '../../modules/sales/server/index.js';

import { pageActor } from '../support/actor-fixture.js';
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store, localAdministratorActor, type Actor } from '../../modules/core/server/index.js';
import type { StockItemBaseView } from '../../modules/operations/shared/index.js';
import { OperationsService } from '../../modules/operations/server/index.js';
import { FlowService, flowActions } from '../../modules/flow/server/index.js';
import { seedBulkDeliveries } from '../../modules/flow/tests/flow-changes-fixture.js';
import { seedBulkOrders } from '../../modules/sales/tests/sales-support-fixture.js';
import { businessBase } from '../support/business-base-fixture.js';
import { quantityUnits } from '../../modules/core/shared/index.js';
import { saveDoc } from '../support/receive-fixture.js';
import { stackActor as editorActor, stackFixture } from '../support/stack-fixture.js';
import { DataManagementService } from '../../modules/admin/server/index.js';
import { must } from '../support/read-result.js';

const actor: Actor = pageActor({ id: 'perf-operator', name: '虚构测试操作员', permissions: ['business:edit'] });

const superActor = (): Actor => ({
  ...actor,
  role: 'super_admin',
  superAdminMode: true,
  superAdminUntil: Date.now() + 600000,
});

const owner = () => localAdministratorActor(superActor());

/** 运行 run 时发出的 SQL 语句和 run 的结果 */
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
/** 一句的查询计划（参数都填 fill，不执行） */
const planOf = (store: Store, sql: string, fill: string | number = 1) =>
  store.db
    .prepare('EXPLAIN QUERY PLAN ' + sql)
    .all(...Array<string | number>((sql.match(/\?/g) || []).length).fill(fill))
    .map((r) => String(r.detail))
    .join(' | ');

test('数据管理改一条记录只按编号读选中的那条；本机管理员改订单只读挂着这张订单的送货单和生产任务，不组装全部记录', () => {
  const f = stackFixture(),
    who = owner(),
    service = new DataManagementService(f.store);
  try {
    const target = f.order([f.line(f.pa)]),
      others = [f.order([f.line(f.pa)]), f.order([f.line(f.pb)])];
    for (const o of [target, ...others]) {
      saveDoc(f.flow, 'task', { date: '2026-10-02', productId: o.lines[0].productId, quantity: '100', unit: '只', orderIds: [o.id] }, editorActor);
      if (o.lines[0].productId === f.pa.id)
        saveDoc(f.flow, 'delivery', { date: '2026-10-06', customerId: f.customer.id, lines: [{ orderId: o.id, orderLineId: o.lines[0].id, stockId: f.fa.id, quantity: '10' }] }, editorActor);
    }
    const record = (run: () => void) => sqlOf(f.store, run).seen;
    const command = (module: string, row: { id: number; version: number }, patch: Record<string, unknown>) => ({
      requestId: randomUUID(),
      module,
      action: 'update',
      items: [{ id: row.id, version: row.version }],
      patch,
      reason: '虚构维护',
    });
    // 整张订单列表、整类单据列表的读法（不带编号范围）
    const wholeOrders = (sql: string) => /FROM orders ORDER BY/.test(sql),
      wholeFlow = (sql: string) => /^SELECT \* FROM flow_documents( WHERE kind=\?)? ORDER BY/.test(sql),
      wholeProducts = (sql: string) => /FROM products ORDER BY/.test(sql);
    // 挂着它的任务安排时已下达，订单的生产状态变过（版本号加一），按现在的版本改
    const order = must(sales(f.store).order(target.id, true), '订单');
    let seen = record(() => service.execute(command('orders', order, { notes: '虚构改备注' }), who, 's'));
    assert.equal(sales(f.store).order(target.id)?.notes, '虚构改备注');
    assert.deepEqual(seen.filter(wholeOrders), [], '不组装全部订单');
    assert.deepEqual(seen.filter(wholeFlow), [], '不读全部送货单、生产任务');
    assert.ok(seen.some((sql) => sql.includes('flow_refs WHERE order_id=?')), '按单据关联圈出这张订单的单据');
    const product = must(sales(f.store).product(f.pa.id), '产品');
    seen = record(() => service.execute(command('products', product, { name: '虚构箱A改名' }), who, 's'));
    assert.equal(sales(f.store).product(f.pa.id)?.name, '虚构箱A改名');
    assert.deepEqual(seen.filter(wholeProducts), [], '不组装全部产品');
    const task = must(f.flow.list('task').find((t) => t.orderIds.includes(target.id)), '生产任务');
    seen = record(() => service.execute(command('task', task, { notes: '虚构任务备注' }), who, 's'));
    assert.equal(f.flow.get(task.id).notes, '虚构任务备注');
    assert.deepEqual(seen.filter(wholeFlow), [], '不组装全部生产任务');
  } finally {
    f.store.close();
  }
});

test('读一张订单、读全部订单：语句条数不随订单量增长，读一张不扫送货单、单据关联、订单明细整张表', () => {
  const counts = [30, 300].map((n) => {
    const f = stackFixture();
    try {
      const created = seedBulkOrders(f.store, f.customer.id, f.pa.id, n);
      seedBulkDeliveries(f.store, f.customer.id, f.fa.id, created.filter((item) => item.orderId % 2 === 1));
      const one = sqlOf(f.store, () => assert.equal(trackedOrder(f.store, 1)?.lines[0].shippedQuantity, 1)).seen;
      for (const sql of one) assert.doesNotMatch(planOf(f.store, sql), /SCAN (flow_documents|flow_refs|order_lines)\b/, sql);
      const ordinary = sqlOf(f.store, () => sales(f.store).orders());
      assert.equal(ordinary.result.length, n);
      assert.equal(ordinary.seen.some((sql) => /flow_documents|purchases|purchase_lines/.test(sql)), false);
      const all = sqlOf(f.store, () => assert.equal(trackOrders(f.store, ordinary.result).length, n)).seen;
      assert.equal(all.length, 2, '一批订单只查一次送货、一次订料');
      assert.deepEqual(sales(f.store).ordersByIds([1, n], true).map((o) => o.id).sort((a, b) => a - b), [1, n]);
      return [one.length, all.length];
    } finally {
      f.store.close();
    }
  });
  assert.deepEqual(counts[0], counts[1], '30 张和 300 张订单发出的语句一样多：' + JSON.stringify(counts));
});

// —— 批量完工、完工预览摘要：只读用到的记录 ——
// import 写在这里是为了只往文件末尾追加；ES 模块的 import 不论写在哪都先加载。

/** 一次被记下的读取：哪个函数、按编号读的那个参数、读回的编号 */
type WatchedRead = { name: string; byIds: RecordIds; ids: number[] };
/** 按编号读的参数：一个编号或一组编号，不给就是全部（照采购库存读库存品的参数） */
type RecordIds = Parameters<OperationsService['items']>[1];
/** 记下的调用里由 from 直接发起的那些；idsArg 取出按编号读的那个参数 */
function directCalls<A extends readonly unknown[]>(
  from: RegExp,
  name: string,
  calls: readonly { arguments: A; result?: readonly { id: number }[]; stack: Error }[],
  idsArg: (args: A) => RecordIds,
): WatchedRead[] {
  // 第 0 行是 Error，第 1 行是 mock 的转手，第 2 行是直接调用方
  return calls
    .filter((c) => from.test(String(c.stack.stack).split('\n')[2] || ''))
    .map((c) => ({ name, byIds: idsArg(c.arguments), ids: (c.result ?? []).map((r) => r.id) }));
}

function isViewsProto(v: unknown): v is OperationsService['views'] {
  return typeof v === 'object' && v !== null && 'purchases' in v && 'items' in v;
}

/** 记下由 from 直接发起的 list、items、purchases 调用；reset 清空记下的，restore 复原。 */
function watchReads(from: RegExp, ops: OperationsService) {
  const viewsProto: unknown = Reflect.getPrototypeOf(ops.views);
  assert.ok(isViewsProto(viewsProto));
  const spies = {
    list: mock.method(FlowService.prototype, 'list'),
    // 基本读法和完整视图都在采购库存（完整视图直接读 repo，不再转调 OperationsService.items），分开记
    items: mock.method(OperationsService.prototype, 'items'),
    viewItems: mock.method(viewsProto, 'items'),
    purchases: mock.method(OperationsService.prototype, 'purchases'),
    viewPurchases: mock.method(viewsProto, 'purchases'),
  };
  return {
    calls: () => [
      ...directCalls(from, 'list', spies.list.mock.calls, (a) => a[3]),
      ...directCalls(from, 'items', spies.items.mock.calls, (a) => a[1]),
      ...directCalls(from, 'items', spies.viewItems.mock.calls, (a) => a[1]),
      ...directCalls(from, 'purchases', spies.purchases.mock.calls, (a) => a[1]),
      ...directCalls(from, 'purchases', spies.viewPurchases.mock.calls, (a) => a[1]),
    ],
    reset() {
      for (const spy of Object.values(spies)) spy.mock.resetCalls();
    },
    restore() {
      for (const spy of Object.values(spies)) spy.mock.restore();
    },
  };
}

/** 完工用的虚构数据：一张订单的产品、关联采购单上的纸板，另有无关的订单、纸板、采购单。 */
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

test('批量完工只按编号读用到的生产任务、采购单和库存品，循环里不再重读；同产品前面新建的成品档案后面的任务照样用上', () => {
  const w = completionWorld(), { store, ops, flow } = w;
  // 读在完工方案里（completion-plan.ts，batch-completion.ts 调它）
  const watch = watchReads(/batch-completion\.ts|completion-plan\.ts/, ops);
  try {
    const others = w.order(w.other), idle = w.order(w.other);
    const otherBoard = w.board('虚构别单纸板'), otherPurchase = w.buy(otherBoard, others.id);
    // 和这批任务都无关的纸板、采购单（挂在没有生产任务的订单上）
    const noise = Array.from({ length: 12 }, (_, i) => w.board('虚构无关纸板' + i)),
      noisePurchases = noise.map((item) => w.buy(item, idle.id));
    const otherFinished = w.base.finished(w.other, { name: '虚构无关成品' });
    const first = w.task(w.product, w.mine, '3'), second = w.task(w.product, w.mine, '2');
    const unrelated = [w.task(w.other, others, '2'), w.task(w.other, others, '2')];
    const run = (input: Record<string, unknown>) =>
      new flowActions.ProductionCompletion(store).execute({ requestId: randomUUID(), date: '2026-10-03', operator: '虚构生产人员', allocation: 'shared-proportional', ...input }, actor);
    const noiseItems = new Set([...noise.map((i) => i.id), otherFinished.id]),
      noisePurchaseIds = new Set(noisePurchases.map((p) => p.id));
    const checkReads = (label: string, unexpectedTasks: number[], unexpectedItems: Set<number>, unexpectedPurchases: Set<number>) => {
      const calls = watch.calls();
      for (const c of calls) assert.ok(Array.isArray(c.byIds), label + '：' + c.name + ' 要按编号读');
      // 库存品、采购单各读一次，循环里不再读
      assert.deepEqual(calls.map((c) => c.name).sort(), ['items', 'list', 'purchases'], label);
      const read = (name: string) => calls.filter((c) => c.name === name).flatMap((c) => c.ids);
      assert.deepEqual(read('list').filter((id) => unexpectedTasks.includes(id)), [], label + '：读到了无关的生产任务');
      assert.deepEqual(read('items').filter((id) => unexpectedItems.has(id)), [], label + '：读到了无关的库存品');
      assert.deepEqual(read('purchases').filter((id) => unexpectedPurchases.has(id)), [], label + '：读到了无关的采购单');
    };

    // 指定任务：顺序按指定的；原料不指定也能从关联采购单唯一匹配；这个产品原来没有成品档案，第一个任务新建、第二个任务用同一个
    const result = run({ taskIds: [second.id, first.id], materials: [{ unit: '张', issued: '5', returned: '0' }] });
    assert.deepEqual(result.results.map((r) => r.taskId), [second.id, first.id]);
    assert.deepEqual(result.materials.map((m) => m.stockId), [w.shared.id]);
    assert.equal(new Set(result.results.map((r) => r.finishedStockId)).size, 1);
    assert.equal(ops.items(true).filter((i) => i.kind === 'finished' && i.productId === w.product.id).length, 1);
    assert.equal(result.count, 5, '一个成品档案、两张完工各登记和确认（任务安排时已下达）');
    checkReads('指定任务', unrelated.map((t) => t.id), new Set([...noiseItems, otherBoard.id]), new Set([...noisePurchaseIds, otherPurchase.id]));

    // 全部待完工：SQL 先按状态筛，取消的任务、完工单不读；顺序和全量列表筛出来的一样
    watch.reset();
    const third = w.task(w.product, w.mine, '2'), dropped = w.task(w.product, w.mine, '2');
    flow.cancel(dropped.id, { version: dropped.version, reason: '虚构取消', acknowledged: true }, actor);
    const expected = flow.list('task').filter((t) => ['draft', 'confirmed'].includes(t.status) && quantityUnits(t.completed) < quantityUnits(t.quantity)).map((t) => t.id);
    assert.deepEqual(expected.sort((a, b) => a - b), [unrelated[0].id, unrelated[1].id, third.id].sort((a, b) => a - b));
    const all = run({ allActive: true, materials: [{ stockId: w.shared.id, unit: '张', issued: '10', returned: '0' }] });
    assert.deepEqual(all.results.map((r) => r.taskId), flow.list('task').filter((t) => expected.includes(t.id)).map((t) => t.id));
    const productions = flow.list('production', true).map((d) => d.id);
    // 这回别的产品的任务也在这批里，它的成品档案、别单纸板是要读的；挂在空订单上的纸板、采购单仍然不读
    checkReads('全部待完工', [dropped.id, ...productions], new Set(noise.map((i) => i.id)), noisePurchaseIds);
    const listed = must(watch.calls().find((c) => c.name === 'list'), '读生产任务的调用').byIds;
    assert.ok(typeof listed === 'object' && !listed.includes(dropped.id), '取消的任务不进编号');
  } finally {
    watch.restore();
    store.close();
  }
});
