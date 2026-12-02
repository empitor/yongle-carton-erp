// 采购库存依赖单据事实的接口：独立装配前拒绝读写且不落库，装配后完成采购、订货、到货，重复登记保留原钩子。
// 内存库、虚构数据。用模块解析钩子隔开登记状态，避免另起进程。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { AppError, type Store } from '../../modules/core/server/index.js';
import type { FlowService } from '../../modules/flow/server/index.js';
import { operationsRegistry, type OperationsService } from '../../modules/operations/server/index.js';
import { clerk, flowFixture } from '../support/flow-fixture.js';
import { orderedPurchase, withArrivalView } from '../support/receive-fixture.js';

type IsolatedRun = (loadFlow: () => Promise<typeof FlowService>, Ops: typeof OperationsService, ErrorType: typeof AppError) => Promise<void>;

async function withIsolatedOperations(run: IsolatedRun) {
  const tag = randomUUID();
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context);
      const isolated = context.parentURL === import.meta.url || context.parentURL?.includes(tag);
      if (!isolated || !result.url.startsWith('file:') || result.url.includes('/node_modules/')) return result;
      const url = new URL(result.url);
      url.searchParams.set('operations-test', tag);
      return { ...result, url: url.href };
    },
  });
  try {
    const { AppError: ErrorType } = await import('../../modules/core/server/index.js');
    const { OperationsService: Ops } = await import('../../modules/operations/server/index.js');
    const loadFlow = async () => {
      const { FlowService } = await import('../../modules/flow/server/index.js');
      return FlowService;
    };
    await run(loadFlow, Ops, ErrorType);
  } finally {
    hooks.deregister();
  }
}

function databaseState(store: Store) {
  const tables = [
    'suppliers', 'purchases', 'purchase_lines', 'stock_items', 'stock_movements', 'stock_movement_revisions',
    'order_batches', 'order_batch_purchases', 'flow_documents', 'flow_refs', 'business_audit', 'operation_requests',
  ];
  return {
    changes: store.db.prepare('SELECT total_changes()').get(),
    tables: Object.fromEntries(tables.map((table) => [table, store.db.prepare('SELECT * FROM ' + table).all()])),
  };
}

test('缺单据流转登记时依赖单据事实的读写报 500，装配后可改排程、登记到货并回读完整视图', async () => {
  const f = flowFixture();
  try {
    const { purchase, batch, input } = orderedPurchase(f, clerk, ['100']);
    const orderBatch = batch();
    const withoutBatch = f.ops.savePurchase({ ...purchase, status: purchase.baseStatus }, clerk, undefined, { skipBatch: true });
    assert.equal(f.ops.views.batchOfPurchase(withoutBatch.id), null);
    const receiveBody = input('20', '虚构登记测试送货单');
    const scheduleBody = {
      expectedVersion: orderBatch.version,
      schedule: [{ rowKey: orderBatch.rows[0].key, quantity: '100', dueDate: '2026-10-30' }],
    };
    const moveBody = {
      expectedVersion: f.raw.version, requestId: randomUUID(),
      action: 'in', quantity: '8', date: '2026-10-08', notes: '虚构手工入库', acknowledged: true,
    };
    const stockInput = { ...f.raw, notes: '虚构改备注', version: f.raw.version };
    const purchaseInput = { ...purchase, notes: '虚构改备注', version: purchase.version };
    await withIsolatedOperations(async (loadFlow, Ops, ErrorType) => {
      const ops = new Ops(f.store);
      const missing = (error: unknown) => error instanceof ErrorType && error.status === 500 && /缺少单据流转/.test(error.message);
      const before = databaseState(f.store);
      assert.equal(ops.purchases(true, purchase.id)[0].id, purchase.id);
      const calls = {
        采购单: () => ops.views.purchases(true, purchase.id),
        库存品: () => ops.views.items(true, f.raw.id),
        库存品引用: () => ops.views.usage(f.finished.id),
        订货单: () => ops.views.batch(orderBatch.id),
        成品批次: () => ops.stockItemBatches(f.finished.id),
        新建采购单: () => ops.savePurchase(purchaseInput, clerk),
        改采购单: () => ops.savePurchase(purchaseInput, clerk, purchase.id),
        采购状态: () => ops.changePurchaseStatus(purchase.id, 'revert', { expectedVersion: purchase.version, requestId: randomUUID() }, clerk),
        新建库存品: () => ops.saveItem({ name: '虚构新纸板', kind: 'raw', unit: '张' }, clerk),
        改库存品: () => ops.saveItem(stockInput, clerk, f.raw.id),
        手工入库: () => ops.move(f.raw.id, moveBody, clerk),
        补订货单: () => ops.ensureBatchFor(withoutBatch.id, clerk),
        改排程: () => ops.saveBatchSchedule(orderBatch.id, scheduleBody, clerk),
        到货: () => ops.registerArrival({ batchId: orderBatch.id }, receiveBody, clerk),
      };
      for (const [name, call] of Object.entries(calls)) assert.throws(call, missing, name);
      assert.deepEqual(databaseState(f.store), before, '业务行、版本、审计、幂等请求都未写入');

      const IsolatedFlow = await loadFlow();
      assert.equal(ops.saveItem(stockInput, clerk, f.raw.id).notes, '虚构改备注');
      assert.equal(ops.savePurchase(purchaseInput, clerk, purchase.id).notes, '虚构改备注');
      assert.equal(ops.ensureBatchFor(withoutBatch.id, clerk).purchases[0].id, withoutBatch.id);
      const scheduled = ops.saveBatchSchedule(orderBatch.id, scheduleBody, clerk);
      assert.equal(scheduled.version, orderBatch.version + 1);
      const result = withArrivalView(ops.registerArrival(
        { batchId: orderBatch.id }, { ...receiveBody, expectedVersion: scheduled.version }, clerk,
      ));
      assert.equal(new IsolatedFlow(f.store).get(result.arrival.id, 'arrival').status, 'confirmed');
      assert.equal(ops.views.purchases(true, purchase.id)[0].lines[0].receivedQuantity, '20');
      assert.equal(ops.views.batch(orderBatch.id).arrivals.length, 1);
      assert.equal(ops.balance(f.raw.id), 20000);
    });
  } finally {
    f.store.close();
  }
});

test('重复登记单据事实报 500，凭原登记仍能读写库存', () => {
  const f = flowFixture();
  try {
    const duplicate = () => operationsRegistry.registerFlow({
      purchaseArrivals: () => assert.fail('重复登记覆盖原钩子'),
      reservedUnits: () => assert.fail('重复登记覆盖原钩子'),
      purchaseReferenced: () => false,
      referencedStock: () => new Set(),
      batchArrivals: () => [],
      batchHasArrivals: () => false,
      documentNumbers: () => new Map(),
      productionFacts: () => new Map(),
      detachPurchaseLines: () => undefined,
      alignStock: () => undefined,
      registerArrival: () => assert.fail('重复登记覆盖原钩子'),
    });
    assert.throws(duplicate, (error) => error instanceof AppError && error.status === 500 && /已登记/.test(error.message));
    assert.equal(f.ops.views.items(true, f.raw.id)[0].reservedUnits, 0);
    assert.equal(f.ops.saveItem({ ...f.raw, notes: '虚构重复登记后仍可改' }, clerk, f.raw.id).notes, '虚构重复登记后仍可改');
  } finally {
    f.store.close();
  }
});
