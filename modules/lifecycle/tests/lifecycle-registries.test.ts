// 删除归档不引业务模块：六类记录的读法、什么时候不能归档、单据是不是全没核对、删后重算都由主人登记。
// 没登记就报错（不当成没有记录、不当成能归档），重复登记报错；归档拦截按登记的先后顺序查，说法和原来一样。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { AppError, registerTableDeletion } from '../../core/server/index.js';
import type { Actor } from '../../core/server/index.js';
import { lifecycleRegistry } from '../server/index.js';
import { changeLifecycle } from '../server/lifecycle.js';
import { businessRecord } from '../server/records.js';
import { deletionPlanners, registeredDeletion, requireDeletionTables } from '../server/registered-deletion.js';
import { sales } from '../../sales/server/index.js';
import type { Order } from '../../sales/shared/index.js';
import type { PurchaseView, RecordEntity } from '../../operations/shared/index.js';
import { fixture } from '../../../tests/support/maintenance-fixture.js';
import { must } from '../../../tests/support/read-result.js';
import { saveDoc } from '../../../tests/support/receive-fixture.js';
import { copyDatabaseSchema } from '../../../tests/support/database-fixture.js';
import { skewOrderTotal } from '../../sales/tests/sales-support-fixture.js';

/** 报的是 500（程序或登记的问题），说法对得上 */
const serverError = (pattern: RegExp) => (e: unknown) => e instanceof AppError && e.status === 500 && pattern.test(e.message);

/** 本进程里业务模块已经加载了：用带唯一查询串的模块钩子在进程内再加载一份只含基础和删除归档的干净模块图 */
async function loadIsolatedCoreAndLifecycle() {
  const tag = randomUUID();
  const selfUrl = import.meta.url;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const res = nextResolve(specifier, context);
      const fromIsolated = context.parentURL === selfUrl || (context.parentURL?.includes(tag) ?? false);
      if (fromIsolated && res.url.startsWith('file:') && !res.url.includes('/node_modules/')) {
        const url = new URL(res.url);
        if (url.searchParams.get('isolated') !== tag) {
          url.searchParams.set('isolated', tag);
          return { ...res, url: url.href };
        }
      }
      return res;
    },
  });
  try {
    const { AppError: IsoAppError, Store, registerRecordKinds, registries: isolated } = await import('../../core/server/index.js');
    // 只把已装配的结构交给隔离实例，业务模块的读法和归档钩子仍留空。
    copyDatabaseSchema(isolated.schemaDefinitions);
    const { lifecycleRegistry: isoLifecycleRegistry } = await import('../server/index.js');
    const { archivedOrConflict, changeLifecycle: isoChangeLifecycle } = await import('../server/lifecycle.js');
    const { businessRecord: isoBusinessRecord, businessRecords } = await import('../server/records.js');
    const { registeredDeletion: isoRegisteredDeletion } = await import('../server/registered-deletion.js');
    return {
      core: { AppError: IsoAppError, Store, registerRecordKinds },
      life: {
        archivedOrConflict,
        businessRecord: isoBusinessRecord,
        businessRecords,
        changeLifecycle: isoChangeLifecycle,
        lifecycleRegistry: isoLifecycleRegistry,
        registeredDeletion: isoRegisteredDeletion,
      },
    };
  } finally {
    hooks.deregister();
  }
}

test('业务模块没加载、少登记一条：读、归档（批量和一条一条）都直接报 500 说明缺什么，不写归档标记', async () => {
  const { core, life } = await loadIsolatedCoreAndLifecycle();
  const store = new core.Store(':memory:');
  try {
    const who: Actor = { id: 'fictional-owner', name: '虚构管理员', permissions: ['business:edit'], role: 'admin', source: 'page' };
    // outcome 记“状态码:说法”，没报错记 ok
    const outcome = (job: () => unknown) => {
      try {
        job();
        return 'ok';
      } catch (e: unknown) {
        if (e instanceof core.AppError) return `${e.status}:${e.message}`;
        return `?:${e instanceof Error ? e.message : String(e)}`;
      }
    };
    const request = (action: 'archive' | 'restore') => ({ action, items: [{ id: 1, version: 1 }] });
    const batch = (entity: RecordEntity, action: 'archive' | 'restore' = 'archive') =>
      outcome(() => life.changeLifecycle(store, entity, request(action), who));
    const single = (entity: RecordEntity, action: 'archive' | 'restore' = 'archive') =>
      outcome(() => life.archivedOrConflict(life.changeLifecycle(store, entity, request(action), who)));

    assert.match(outcome(() => life.businessRecords(store, 'customers')), /^500:读取“customers”记录前没有模块登记读取方式/);
    assert.match(outcome(() => life.businessRecord(store, 'stock_items', 1)), /^500:读取“stock_items”记录前没有模块登记读取方式/);
    // 客户（没有一定要的拦截）没登记读法：归档、恢复都报缺读法
    for (const [label, actual] of [
      ['noReaderBatch', batch('customers')],
      ['noReaderSingle', single('customers')],
      ['noReaderRestore', single('customers', 'restore')],
    ] as const)
      assert.match(actual, /^500:读取“customers”记录前没有模块登记读取方式/, label);
    // 库存品一样都没登记：恢复报缺读法，归档先报缺拦截
    assert.match(batch('stock_items', 'restore'), /^500:读取“stock_items”记录前没有模块登记读取方式/);
    assert.match(
      single('stock_items'),
      /^500:归档“stock_items”前要单据流转模块的第 10 条、采购库存模块的第 20 条、单据流转模块的第 30 条、采购库存模块的第 40 条拦截规则/,
    );
    core.registerRecordKinds('客户产品订单', ['orders']);
    core.registerRecordKinds('采购库存', ['purchases']);
    // 订单只登记读法、不登记拦截：说出缺哪个模块的哪一条
    life.lifecycleRegistry.registerReader('客户产品订单', 'orders', () => [stubOrder]);
    const noBlockers = /^500:归档“orders”前要单据流转模块的第 10 条、客户产品订单模块的第 20 条拦截规则，但没有登记/;
    assert.match(batch('orders'), noBlockers);
    assert.match(single('orders'), noBlockers, '一条一条归档也是 500，不变成 409');
    life.lifecycleRegistry.registerArchiveBlocker({ module: '客户产品订单', entity: 'orders', order: 20, check: () => null });
    assert.match(batch('orders'), /^500:归档“orders”前要单据流转模块的第 10 条拦截规则/);
    assert.equal(store.archived('orders', 1), false);
    // 采购单登记了第 10 条（没核对的单据）、漏了第 20 条（没到齐）
    life.lifecycleRegistry.registerReader('单据流转', 'purchases', () => [stubPurchase]);
    life.lifecycleRegistry.registerArchiveBlocker({ module: '单据流转', entity: 'purchases', order: 10, check: () => null });
    assert.match(batch('purchases'), /^500:归档“purchases”前要单据流转模块的第 20 条拦截规则/);
    assert.match(single('purchases'), /^500:归档“purchases”前要单据流转模块的第 20 条拦截规则/);
    assert.equal(store.archived('purchases', 1), false, '缺拦截时不写归档标记');
    // 恢复不查拦截
    assert.equal(single('purchases', 'restore'), 'ok');
    // 补上第 20 条就能归档
    life.lifecycleRegistry.registerArchiveBlocker({ module: '单据流转', entity: 'purchases', order: 20, check: () => null });
    assert.equal(single('purchases'), 'ok');
    assert.equal(store.archived('purchases', 1), true);
    assert.match(
      outcome(() => life.registeredDeletion.isDraft(store, 'flow_documents', 'delivery', [1])),
      /^500:判断“flow_documents”是否全是未核对记录前没有模块登记规则/,
    );
    assert.match(
      outcome(() => life.registeredDeletion.after(store, [], ['flow_documents'])),
      /^500:删除要改“flow_documents”表，但它所属的模块没有登记删除规则/,
    );
    assert.equal(
      outcome(() => life.registeredDeletion.after(store, [{ table: 'flow_documents', row: { __rowid: 1 } }])),
      'ok',
      '没说一定要的表没人登记删后重算就不调',
    );
  } finally {
    store.close();
  }
});

test('表的主人没登记“是不是全没核对”“删后重算”：问到、一定要它时报错', () => {
  const f = fixture();
  try {
    assert.throws(() => registeredDeletion.isDraft(f.store, 'customers', 'delivery', [1]), /判断“customers”是否全是未核对记录前没有模块登记规则/);
    assert.throws(
      () => registeredDeletion.after(f.store, [], ['customers']),
      serverError(/删改“customers”后需要重算派生状态，但所属模块没有登记删后重算规则/),
    );
    assert.doesNotThrow(() => registeredDeletion.after(f.store, [{ table: 'customers', row: { __rowid: 1 } }]));
    // 单据流转登记的：全是这一种、还没核对的才算；选了不存在的、别的种类的、已核对的都不算
    const draft = f.flow.save('delivery', deliveryInput(f), f.who);
    const confirmed = f.task();
    assert.equal(registeredDeletion.isDraft(f.store, 'flow_documents', 'delivery', [draft.id]), true);
    assert.equal(registeredDeletion.isDraft(f.store, 'flow_documents', 'task', [draft.id]), false);
    assert.equal(registeredDeletion.isDraft(f.store, 'flow_documents', 'task', [confirmed.id]), false);
    assert.equal(registeredDeletion.isDraft(f.store, 'flow_documents', 'delivery', [draft.id, draft.id + 1000]), false);
  } finally {
    f.store.close();
  }
});

test('删了没挂单据的记录也照样删后重算：对不上的订单合计校正回来、版本号加一', () => {
  const f = fixture();
  try {
    const order = () => must(sales.records(f.store).order(f.order.id, true), '订单');
    const right = order();
    skewOrderTotal(f.store, f.order.id);
    const lonely = f.base.customer({ name: '虚构无关客户' });
    f.del('customers', lonely);
    assert.equal(sales.records(f.store).customer(lonely.id, true), undefined);
    assert.equal(order().totalCents, right.totalCents);
    assert.equal(order().version, right.version + 1);
  } finally {
    f.store.close();
  }
});

test('同一类记录的读法、同一张表的删除规则、同一条归档拦截只能登记一次：再登记报 500，原来的照旧', () => {
  // 同一模块、别的模块再登记读法都报错
  assert.throws(
    () => lifecycleRegistry.registerReader('客户产品订单', 'customers', () => []),
    serverError(/“customers”记录的读取方式已由客户产品订单登记，不能再登记一次/),
  );
  assert.throws(() => lifecycleRegistry.registerReader('采购库存', 'customers', () => []), serverError(/“customers”记录的读取方式已由客户产品订单登记/));
  assert.throws(
    () => lifecycleRegistry.registerArchiveBlocker({ module: '单据流转', entity: 'orders', order: 10, check: () => null }),
    /单据流转登记的“orders”归档拦截第 10 条已经登记过/,
  );
  // 同一模块再登记单据表：整份不收，排在前面的新表也不登记、规划规则不加
  const planners = deletionPlanners('after').length;
  assert.throws(
    () =>
      registerTableDeletion({
        module: '单据流转',
        tables: {
          fictional_extra: { remove: () => {}, readForPlan: () => [] },
          flow_documents: { remove: () => {}, readForPlan: () => [] },
        },
        planners: [{ phase: 'after', order: 999, run: () => false }],
        draftOnly: () => true,
        afterDeletion: () => {
          throw new Error('重复登记的删后重算不该被调到');
        },
      }),
    serverError(/flow_documents 表的删除规则已由单据流转登记，不能再登记一次/),
  );
  assert.throws(() => requireDeletionTables(['fictional_extra']), /删除要改“fictional_extra”表，但它所属的模块没有登记删除规则/);
  assert.equal(deletionPlanners('after').length, planners);
  const f = fixture();
  try {
    assert.equal(must(businessRecord(f.store, 'customers', f.customer.id), '客户').id, f.customer.id);
    const task = f.task();
    assert.equal(registeredDeletion.isDraft(f.store, 'flow_documents', 'task', [task.id]), false, '原来的“是不是全没核对”照旧');
    assert.doesNotThrow(() => registeredDeletion.after(f.store, [], ['flow_documents']), '原来的删后重算照旧');
    assert.equal(archiveMessage(f, 'customers', f.customer), '已归档，能在归档里恢复');
  } finally {
    f.store.close();
  }
});

test('归档拦截按顺序查：先没核对的单据，再库存不是零，再成品没做完的生产任务、没到齐的采购；说法和原来一样', () => {
  const f = fixture();
  try {
    const row = <E extends RecordEntity>(entity: E, id: number) => must(businessRecord(f.store, entity, id, true), entity);
    // 纸板：采购单 1000 张一张没到
    assert.match(archiveMessage(f, 'stock_items', row('stock_items', f.raw.id)), /^这个库存品还有没到齐的采购，不能归档/);
    assert.match(archiveMessage(f, 'purchases', row('purchases', f.purchase.id)), /^这张采购单还没到齐，不能归档/);
    // 存一张没核对的到货：挂着它的纸板、采购单先报没核对的单据
    const arrival = saveDoc(f.flow, 'arrival', arrivalInput(f), f.who);
    assert.match(archiveMessage(f, 'stock_items', row('stock_items', f.raw.id)), /^还有没核对的关联单据，不能归档/);
    assert.match(archiveMessage(f, 'purchases', row('purchases', f.purchase.id)), /^还有没核对的关联单据，不能归档/);
    // 核对以后有了库存
    f.base.check(arrival);
    assert.match(archiveMessage(f, 'stock_items', row('stock_items', f.raw.id)), /^库存还不是零，不能归档；先出库或盘点清零，再归档。$/);
    // 成品（采购只收纸板，成品没有采购）：有没做完的生产任务就报它；完工入了库、任务还没做完，先报库存不是零
    const task = f.task();
    assert.match(archiveMessage(f, 'stock_items', row('stock_items', f.finished.id)), /^这个成品还有未完成的生产任务，不能归档/);
    f.production(task.id);
    assert.match(archiveMessage(f, 'stock_items', row('stock_items', f.finished.id)), /^库存还不是零，不能归档/);
    // 订单：挂着没核对的送货单先报它，删了送货单再报没发完货
    const delivery = f.flow.save('delivery', deliveryInput(f), f.who);
    assert.match(archiveMessage(f, 'orders', row('orders', f.order.id)), /^还有没核对的关联单据，不能归档/);
    f.del('delivery', f.flow.get(delivery.id));
    assert.match(archiveMessage(f, 'orders', row('orders', f.order.id)), /^订单还没发完货，不能归档/);
  } finally {
    f.store.close();
  }
});

test('库存不是零、同时挂着没核对的单据：先报没核对的单据，删了单据才报库存不是零', () => {
  const f = fixture();
  try {
    const raw = () => must(businessRecord(f.store, 'stock_items', f.raw.id, true), '纸板');
    f.arrival();
    assert.ok(f.ops.balance(f.raw.id) > 0, '纸板有库存');
    // 一张没核对的完工单领用这种纸板
    const draft = saveDoc(
      f.flow,
      'production',
      {
        date: '2026-10-27',
        productId: f.product.id,
        finishedStockId: f.finished.id,
        goodQuantity: '10',
        operator: '虚构员工',
        taskId: null,
        materials: [{ stockId: f.raw.id, issued: '10', returned: '0' }],
      },
      f.who,
    );
    assert.match(archiveMessage(f, 'stock_items', raw()), /^还有没核对的关联单据，不能归档/);
    f.del('production', f.flow.get(draft.id));
    assert.match(archiveMessage(f, 'stock_items', raw()), /^库存还不是零，不能归档/);
  } finally {
    f.store.close();
  }
});

type Fixture = ReturnType<typeof fixture>;
function archiveMessage(f: Fixture, entity: RecordEntity, row: { id: number; version: number }) {
  return changeLifecycle(f.store, entity, { action: 'archive', items: [{ id: row.id, version: row.version }] }, f.who).results[0].message;
}
const deliveryInput = (f: Fixture) => ({
  date: '2026-10-27',
  customerId: f.customer.id,
  lines: [{ orderId: f.order.id, orderLineId: f.order.lines[0].id, stockId: f.finished.id, quantity: '100' }],
});
const arrivalInput = (f: Fixture) => ({
  date: '2026-10-27',
  supplierId: f.supplier.id,
  reference: randomUUID(),
  lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '1000', purchaseLineId: f.purchase.lines[0].id }],
});
const stubOrder: Order = {
  id: 1,
  number: 'SO-1',
  customerId: 1,
  customerName: '虚构客户',
  orderDate: '2026-10-27',
  deliveryDate: '2026-10-27',
  status: '生产中',
  notes: '',
  costs: null,
  version: 1,
  totalCents: 0,
  costCents: null,
  createdAt: '2026-10-27',
  updatedAt: '2026-10-27',
  lines: [],
};
const stubPurchase: PurchaseView = {
  id: 1,
  number: 'PO-1',
  supplierId: 1,
  supplierName: '虚构供应商',
  customerOrderId: null,
  orderDate: '2026-10-27',
  expectedDate: null,
  baseStatus: '已订货',
  notes: '',
  version: 1,
  createdAt: '2026-10-27',
  updatedAt: '2026-10-27',
  businessStatus: '已订货',
  arrivalProgress: '未到货',
  arrivalSummary: { progress: '未到货', completedLines: 0, totalLines: 0 },
  status: '已订货',
  customerOrderNumber: '',
  orderIds: [],
  customerOrders: [],
  totalAmount: null,
  archived: false,
  lines: [],
  receivedAmount: null,
  receipts: [],
};
