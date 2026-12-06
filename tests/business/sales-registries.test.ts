// 客户产品订单唯一保存入口与上层登记口子（modules/sales/server/registry.ts、modules/sales/server/save-record.ts）：
// 未加载单据流转或采购库存时，触发改客户/改产品/读写订单进度必报 500 且不写入；重复登记必报 500 且保留首份；
// 正式导入走同一保存入口并校验权限与事务，订单落库失败时整批回滚；改单连带与删厂区、同步成品库存在同一保存点内原子回滚。
// 内存库或临时目录、虚构数据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { copyDatabaseSchema } from '../support/database-fixture.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AppError, Store, localAdministratorActor } from '../../modules/core/server/index.js';
import '../../modules/flow/server/index.js';
import '../../modules/operations/server/index.js';
import { sales, salesRegistry, saveBusinessRecord } from '../../modules/sales/server/index.js';
import { pageActor } from '../support/actor-fixture.js';
import { businessBase } from '../support/business-base-fixture.js';
import { fixture } from '../support/maintenance-fixture.js';
import { viewAs } from '../support/read-result.js';
import { saveDoc } from '../support/receive-fixture.js';
import { failFlowDocumentUpdate } from '../../modules/flow/tests/flow-changes-fixture.js';
import { failOrderLineInsert } from '../../modules/sales/tests/sales-support-fixture.js';

const orderInputOf = (customerId: number, product: { id: number; name: string }) => ({
  customerId,
  orderDate: '2026-10-27',
  deliveryDate: '2026-10-30',
  status: '已确认',
  lines: [{ productId: product.id, productName: product.name, quantity: 100, unit: '只', unitPriceCents: 100 }],
});
const serverError = (pattern: RegExp) => (e: unknown) => e instanceof AppError && e.status === 500 && pattern.test(e.message);
const forbiddenError = (pattern: RegExp) => (e: unknown) => e instanceof AppError && e.status === 403 && pattern.test(e.message);

async function loadIsolatedSales() {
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
    // 只登记建库所需的结构，保留这份销售模块的业务钩子为空。
    const { AppError: IsoAppError, Store: IsoStore, registries: isolated } = await import('../../modules/core/server/index.js');
    copyDatabaseSchema(isolated.schemaDefinitions);
    const {
      sales: isoSales,
      salesRegistry: isoRegistry,
      saveBusinessRecord: isoSave,
    } = await import('../../modules/sales/server/index.js');
    // trackedOrder、trackOrders 不在出口：经客户产品订单的测试夹具拿（夹具先加载出口，和上面是同一份隔离的模块）
    const { trackedOrder: isoTrackedOrder, trackOrders: isoTrackOrders } = await import(
      '../../modules/sales/tests/sales-support-fixture.js'
    );
    return { IsoAppError, IsoStore, isoSales, isoRegistry, isoSave, isoTrackedOrder, isoTrackOrders };
  } finally {
    hooks.deregister();
  }
}

test('上层未加载或只加载一半：改客户、改产品、保存订单和读订单进度都直接报 500 且零写入', async () => {
  const { IsoAppError, IsoStore, isoSales, isoRegistry, isoSave, isoTrackedOrder, isoTrackOrders } = await loadIsolatedSales();
  const manual = { source: 'manual-ui' as const, operatorId: null };
  const is500 = (pattern: RegExp) => (e: unknown) => e instanceof IsoAppError && e.status === 500 && pattern.test(e.message);
  // 两个模块都没登记时读订单进度：订单要先有（没登记建不了单），用正式装配在临时库里建一张，再用隔离的一份打开
  const dir = mkdtempSync(join(tmpdir(), 'erp-sales-registries-')),
    file = join(dir, 'erp.sqlite');
  const seed = new Store(file);
  let seededId: number;
  try {
    const c = saveBusinessRecord(seed, { entity: 'customers', action: 'create', input: { name: '虚构已有订单客户' } }, manual);
    const p = saveBusinessRecord(seed, { entity: 'products', action: 'create', input: { name: '虚构已有订单纸箱', customerId: c.id } }, manual);
    seededId = saveBusinessRecord(seed, { entity: 'orders', action: 'create', input: orderInputOf(c.id, p) }, manual).id;
  } finally {
    seed.close();
  }
  const seeded = new IsoStore(file);
  try {
    assert.ok(isoSales(seeded).order(seededId), '隔离的一份读得到订单本身');
    assert.throws(() => isoTrackedOrder(seeded, seededId), is500(/单据流转/), '都没登记时读单条订单进度报 500');
    assert.throws(() => isoTrackOrders(seeded, []), is500(/单据流转/), '都没登记时批量补进度报 500');
  } finally {
    seeded.close();
    rmSync(dir, { recursive: true, force: true });
  }
  const store = new IsoStore(':memory:');
  try {
    // 纯新建客户、新建产品不依赖上层钩子
    const customer = isoSave(store, { entity: 'customers', action: 'create', input: { name: '虚构独立客户' } }, manual);
    const product = isoSave(store, { entity: 'products', action: 'create', input: { name: '虚构独立纸箱', customerId: customer.id } }, manual);

    // 缺单据流转：改客户、建订单、读进度都报 500 且不改库
    assert.throws(
      () => isoSave(store, { entity: 'customers', action: 'update', id: customer.id, input: { name: '不应写入', version: customer.version } }, manual),
      is500(/单据流转/),
    );
    assert.equal(isoSales(store).customer(customer.id)?.name, '虚构独立客户');

    // 缺采购库存：改产品报 500 且不改库
    assert.throws(
      () => isoSave(store, { entity: 'products', action: 'update', id: product.id, input: { name: '不应写入', version: product.version } }, manual),
      is500(/采购库存/),
    );
    assert.equal(isoSales(store).product(product.id)?.name, '虚构独立纸箱');

    const orderInput = orderInputOf(customer.id, product);
    assert.throws(() => isoSave(store, { entity: 'orders', action: 'create', input: orderInput }, manual), is500(/单据流转/));
    assert.equal(isoSales(store).orders().length, 0);

    // 只登记单据流转、仍缺采购库存：新建订单与读进度仍报 500
    const flowStub = {
      orderEditGuard: () => undefined,
      planOrderEdit: () => ({ touchesDocuments: false, apply: () => undefined }),
      finishOrderEdit: () => undefined,
      refreshSavedOrder: () => false,
      pendingDeliveryNumbers: () => [],
      clearHistoricalDeliverySites: () => undefined,
      followCustomerEdits: () => undefined,
      shippedByLine: () => new Map<number, number>(),
    };
    isoRegistry.registerFlow(flowStub);
    assert.throws(() => isoRegistry.registerFlow(flowStub), is500(/已登记/), '重复登记单据流转报 500');
    assert.throws(() => isoSave(store, { entity: 'orders', action: 'create', input: orderInput }, manual), is500(/采购库存/));
    assert.throws(() => isoTrackOrders(store, []), is500(/采购库存/));

    // 补齐采购库存后，建单与读进度恢复正常；再重复登记采购库存报 500 且不覆盖原回调
    let synced = 0;
    const opsStub = {
      syncFinishedStock: () => { synced++; },
      materialByOrder: () => new Map(),
    };
    isoRegistry.registerOperations(opsStub);
    assert.throws(() => isoRegistry.registerOperations(opsStub), is500(/已登记/), '重复登记采购库存报 500');

    const saved = isoSave(store, { entity: 'orders', action: 'create', input: orderInput }, manual);
    assert.equal(isoTrackedOrder(store, saved.id)?.id, saved.id);
    isoSave(store, { entity: 'products', action: 'update', id: product.id, input: { name: '虚构更新后纸箱', version: product.version } }, manual);
    assert.equal(synced, 1, '首份采购库存回调保持生效');
  } finally {
    store.close();
  }
});

test('正式装配下重复登记 salesRegistry 报 500 且保留原有真实回调', () => {
  assert.throws(
    () =>
      salesRegistry.registerFlow({
        orderEditGuard: () => undefined,
        planOrderEdit: () => ({ touchesDocuments: false, apply: () => undefined }),
        finishOrderEdit: () => undefined,
        refreshSavedOrder: () => false,
        pendingDeliveryNumbers: () => [],
        clearHistoricalDeliverySites: () => undefined,
        followCustomerEdits: () => undefined,
        shippedByLine: () => new Map(),
      }),
    serverError(/已登记/),
  );
  assert.throws(
    () => salesRegistry.registerOperations({ syncFinishedStock: () => undefined, materialByOrder: () => new Map() }),
    serverError(/已登记/),
  );
});

test('正式导入来源守卫：只允许事务内新建且必须具备 business:edit 和 import:execute 权限', () => {
  const store = new Store(':memory:');
  try {
    const noImport = pageActor({ id: 'u1', name: '无导入权', permissions: ['business:edit'], role: 'admin' });
    const full = pageActor({ id: 'u2', name: '导入员', permissions: ['business:edit', 'import:execute'], role: 'admin' });
    assert.throws(
      () => saveBusinessRecord(store, { entity: 'customers', action: 'update', id: 1, input: { name: '改' } }, { source: 'formal-import', actor: full }),
      forbiddenError(/只能新建/),
    );
    assert.throws(
      () => saveBusinessRecord(store, { entity: 'customers', action: 'create', input: { name: '无权客户' } }, { source: 'formal-import', actor: noImport }),
      forbiddenError(/权限/),
    );
    assert.throws(
      () => saveBusinessRecord(store, { entity: 'customers', action: 'create', input: { name: '事务外客户' } }, { source: 'formal-import', actor: full }),
      serverError(/事务/),
    );
    // 外层事务里新建客户和产品后，订单写入失败时整批回滚：先是校验拒收（没明细），再是订单头已落库、明细落库时出故障
    const imported = { source: 'formal-import' as const, actor: full };
    store.db.exec('BEGIN IMMEDIATE');
    try {
      const c = saveBusinessRecord(store, { entity: 'customers', action: 'create', input: { name: '虚构导入客户' } }, imported);
      const p = saveBusinessRecord(
        store,
        { entity: 'products', action: 'create', input: { name: '虚构导入纸箱', customerId: c.id, confirmDistinct: true } },
        imported,
      );
      assert.throws(
        () => saveBusinessRecord(store, { entity: 'orders', action: 'create', input: { ...orderInputOf(c.id, p), lines: [] } }, imported),
        (e: unknown) => e instanceof Error && e.message.includes('至少要有一行明细'),
      );
      const restoreLines = failOrderLineInsert(store);
      assert.throws(
        () => saveBusinessRecord(store, { entity: 'orders', action: 'create', input: orderInputOf(c.id, p) }, imported),
        /虚构：写订单明细失败/,
      );
      restoreLines();
      assert.ok(store.db.isTransaction, '保存入口出错不替外层收事务');
      assert.equal(sales(store).orders().length, 0, '订单头随保存点退回');
      assert.equal(sales(store).customers().length, 1, '外层回滚前客户还在事务里');
      store.db.exec('ROLLBACK');
    } catch (e) {
      if (store.db.isTransaction) store.db.exec('ROLLBACK');
      throw e;
    }
    assert.equal(sales(store).customers().length, 0);
    assert.equal(sales(store).products().length, 0);
    assert.equal(sales(store).orders().length, 0);
  } finally {
    store.close();
  }
});

test('归档待送货单也拦删厂区；删厂区与改名同时改只同步待送货单一次；管理员改单连带遇写故障全部回滚', () => {
  const f = fixture();
  try {
    const admin = localAdministratorActor(f.who);
    const base = businessBase(admin, f.store);
    const cust = base.customer({
      name: '虚构双厂客户',
      sites: [
        { name: '虚构东厂', address: '虚构一路', isDefault: true },
        { name: '虚构西厂', address: '虚构二路' },
      ],
    });
    const prod = base.product({ name: '虚构双厂箱', customerId: cust.id });
    const stock = base.finished(prod, {}, { quantity: '500', date: '2026-10-20' });
    const ord = base.order(cust, [base.line(prod, 200)]);
    const pending = saveDoc(
      f.flow,
      'delivery',
      { date: '2026-10-27', customerId: cust.id, siteId: cust.sites[1].id, lines: [{ orderId: ord.id, orderLineId: ord.lines[0].id, stockId: stock.id, quantity: '50' }] },
      admin,
    );
    // 即使待送货单已归档，仍拦截删除它引用的厂区
    f.store.markArchived('flow_delivery', pending.id, admin.id);
    const adminCtx = { source: 'manual-ui' as const, operatorId: admin.id, actor: admin, superAdminMode: true };
    assert.throws(
      () => saveBusinessRecord(f.store, { entity: 'customers', action: 'update', id: cust.id, input: { ...cust, sites: [cust.sites[0]], version: cust.version } }, adminCtx),
      (e: unknown) => e instanceof AppError && e.status === 409 && e.message.includes(pending.number),
    );
    f.store.unarchive('flow_delivery', pending.id);
    // 核对送货单变成历史单据，再挂一张东厂待送货单；同时改客户名并删西厂：只同步待送货单一次（版本号只 +1）
    base.check(pending);
    const open = saveDoc(f.flow, 'delivery', { date: '2026-10-28', customerId: cust.id, siteId: cust.sites[0].id, lines: [{ orderId: ord.id, orderLineId: ord.lines[0].id, stockId: stock.id, quantity: '50' }] }, admin);
    const openBeforeVersion = open.version;
    const latestCust = sales(f.store).customer(cust.id);
    assert.ok(latestCust);
    saveBusinessRecord(
      f.store,
      { entity: 'customers', action: 'update', id: cust.id, input: { ...latestCust, name: '虚构改名客户', sites: [{ ...latestCust.sites[0], address: '虚构一路（新地址）' }], version: latestCust.version } },
      { source: 'manual-ui', operatorId: admin.id, actor: admin },
    );
    assert.equal(f.flow.get(open.id).version, openBeforeVersion + 1, '改名、改厂区地址并删另一厂区只同步待送货单一次');
    assert.equal(viewAs(f.flow.get(pending.id), 'delivery').siteId, null, '历史送货单已解除厂区引用');

    // 管理员改单连带拆单过程中注入数据库故障：订单和单据全部回滚不变
    const other = base.customer({ name: '虚构转入客户' });
    const ordBefore = sales(f.store).order(ord.id);
    assert.ok(ordBefore);
    const restoreDocuments = failFlowDocumentUpdate(f.store);
    assert.throws(
      () => saveBusinessRecord(f.store, { entity: 'orders', action: 'update', id: ord.id, input: { ...ordBefore, customerId: other.id, version: ordBefore.version } }, adminCtx),
      /虚构：改单据失败/,
    );
    restoreDocuments();
    assert.equal(sales(f.store).order(ord.id)?.customerId, cust.id);
    assert.equal(viewAs(f.flow.get(open.id), 'delivery').customerId, cust.id);
  } finally {
    f.store.close();
  }
});
