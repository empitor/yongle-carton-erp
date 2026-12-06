// 删除测试共用的准备：几张不同状态的单据、带导入记录的订单、影响清单用的采购到货生产送货。
import type { FlowKind } from '../../modules/flow/shared/index.js';
import { DatabaseMaintenanceService } from '../../modules/lifecycle/tests/lifecycle-support-fixture.js';
// 删除时识别导入按登记的规则配合（modules/core/server/records/deletion-rules.ts），正式服务启动时都会加载
import '../../modules/import/server/index.js';
import { flowDocumentExists } from '../../modules/flow/tests/flow-changes-fixture.js';
import { readImportExecution, seedImportExecution } from '../../modules/import/tests/import-support-fixture.js';
import { mergeIntoBatch } from '../../modules/operations/tests/stock-changes-fixture.js';
import { saveDoc } from './receive-fixture.js';
import { actor } from './actor-fixture.js';
import { businessBase, standardRecords } from './business-base-fixture.js';

export { mergeIntoBatch };

/** 一张还没核对的到货单（不挂采购单）、一张已下达生产任务（安排即下达）、一张已入库的到货单；操作人都不是本机管理员（服务器上的远程账号）。 */
export function setup() {
  const base = businessBase(actor),
    { store, flow } = base,
    service = new DatabaseMaintenanceService(store);
  const product = base.product();
  const task = (quantity: string) =>
    saveDoc(flow,
      'task',
      { date: '2026-11-09', plannedDate: '2026-11-10', productId: product.id, quantity, unit: '只', orderIds: [], notes: '' },
      actor,
    );
  const supplier = base.supplier();
  const arrival = (reference: string) =>
    saveDoc(flow, 'arrival', { date: '2026-11-09', supplierId: supplier.id, reference, lines: [{ item: { name: '虚构纸板', unit: '张' }, quantity: '10' }] }, actor);
  const draft = arrival('虚构送货单-待核对'),
    live = task('200'),
    pending = arrival('虚构送货单-已入库');
  const stocked = base.check(pending);
  const selection = (doc: { kind: string; id: number; version: number }) => ({ module: doc.kind, items: [{ id: doc.id, version: doc.version }], inventoryPolicy: 'preserve' });
  const exists = (id: number) => flowDocumentExists(store, id);
  return { store, flow, base, service, draft, live, stocked, selection, exists, task, arrival };
}

/*
 * 删除记录时各模块按登记的规则配合（modules/core/server/records/deletion-rules.ts）：
 * 删除引擎、永久删除只调登记的规则，表由它的主人写；没登记的表宁可拒绝，也不由删除路径直接写。
 */
export function orderWithImports() {
  const base = businessBase(actor),
    { store } = base;
  const customer = base.customer(),
    product = base.product();
  const order = (n: number) => base.order(customer, [base.line(product, 100 * n)], { orderDate: '2026-11-01', deliveryDate: '2026-11-20' });
  const target = order(1),
    other = order(2);
  // 两条导入记录：挂着这张订单的、挂着别的订单的
  seedImportExecution(store, 'linked', target.id);
  seedImportExecution(store, 'other', other.id);
  const execution = (id: string) => readImportExecution(store, id);
  return { store, customer, target, other, execution };
}

/**
 * 删除窗口和助手卡片里的影响清单给人看的样子（modules/lifecycle/web/deletion-impact.ts）和库存说明（inventoryEffect）：
 * 一张采购单全部到货、到货的纸板又领了 10 张做成品，再加一张待送货的送货单。
 */
export function listingFixture() {
  const base = businessBase(actor),
    { store, ops, flow } = base,
    service = new DatabaseMaintenanceService(store);
  const { customer, product, supplier, raw, finished } = standardRecords(base, {
    customer: { name: '虚构清单客户' },
    product: { name: '虚构清单产品' },
    supplier: { name: '虚构清单供应商' },
    raw: { name: '虚构清单纸板' },
    finished: { name: '虚构清单成品' },
  });
  const buy = () =>
    ops.savePurchase(
      {
        supplierId: supplier.id,
        status: '已订货',
        orderDate: '2026-11-01',
        lines: [{ stockItemId: raw.id, name: raw.name, unit: '张', quantity: '1000', unitPrice: '1', priceBasis: 'quantity' }],
      },
      actor,
    );
  const purchase = buy();
  const confirm = (kind: FlowKind, input: Record<string, unknown>) => base.check(saveDoc(flow, kind, { date: '2026-11-07', ...input }, actor));
  confirm('arrival', {
    supplierId: supplier.id,
    reference: 'FICT-LIST-1',
    lines: [{ stockId: raw.id, purchaseLineId: purchase.lines[0].id, item: { name: raw.name, unit: '张' }, quantity: '1000', unitPrice: '1', priceBasis: 'quantity' }],
  });
  const task = saveDoc(flow, 'task', { date: '2026-11-07', productId: product.id, quantity: '100', unit: '只', orderIds: [] }, actor); // 安排生产即下达，没有核对这一步
  confirm('production', {
    taskId: task.id,
    productId: product.id,
    finishedStockId: finished.id,
    goodQuantity: '100',
    operator: '虚构员工',
    materials: [{ stockId: raw.id, issued: '10', returned: '0' }],
  });
  const order = base.order(customer, [base.line(product, 100)], { orderDate: '2026-11-01', deliveryDate: '2026-11-30' });
  const draft = saveDoc(flow, 
    'delivery',
    { date: '2026-11-08', plannedDate: '2026-11-08', customerId: customer.id, address: '', contact: '', phone: '', lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: finished.id, quantity: '10', notes: '' }], notes: '' },
    actor,
  );
  return { store, ops, flow, service, supplier, raw, purchase, buy, draft, product };
}
