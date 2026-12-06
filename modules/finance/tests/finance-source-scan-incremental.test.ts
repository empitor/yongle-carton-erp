// 补扫平时只对照改过的（modules/finance/server/events/source-scan.ts 的 scanSources，靠基础的改动记号）：和全量对照完全一样。
// 临时目录里的库开两条连接：A 上依次做确认、财务补扫、撤销、更正、数据管理改单、删除（库存改回、库存不动）、盘点流水新建改写删除、
// 初始化，每步之后 A 接着对照的结果和 B（每次新开的只读连接，全量对照）完全一样，A 这一步里不读全量的表头和观察记录；
// B 写了单据 A 照样看得到（走全量）。改动漏记了（测试里拿掉单据的改动记号触发器）：结账检查另列一步报出单号、不卡结账，
// 之后改回全量对照。虚构数据，库在临时目录或内存里。
import '../../flow/server/index.js';
// 初始化要各模块登记的清空规则
import '../../inbox/server/index.js';
import '../../import/server/index.js';
import '../server/index.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { BusinessReset, DataManagementService } from '../../admin/tests/admin-services-fixture.js';
import { DatabaseMaintenanceService } from '../../lifecycle/tests/lifecycle-support-fixture.js';
import { documentCorrections } from '../../flow/server/index.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceClosing } from '../server/reports/closing.js';
import { financeForAssistant } from '../server/index.js';
import { scanSources } from '../server/events/source-scan.js';
import { deliveryDoc, maker, newSettings, physical } from './finance-fixture.js';
import { businessBase, standardRecords } from '../../../tests/support/business-base-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';
import { command, owner } from '../../../tests/support/data-management-fixture.js';
import { saveDoc } from '../../../tests/support/receive-fixture.js';

/** 临时目录里的库（A 连接），用完关掉、删目录 */
function fileStore() {
  const dir = mkdtempSync(join(tmpdir(), 'erp-source-scan-'));
  const path = join(dir, 'erp.sqlite');
  const store = new Store(path);
  const close = () => {
    store.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  };
  return { path, store, close };
}

/** 连接 db 上跑 run 时准备的语句（每条 SQL 一次） */
function statementsOf<T>(db: DatabaseSync, run: () => T) {
  const seen: string[] = [],
    prepare = db.prepare.bind(db);
  db.prepare = (sql: string) => (seen.push(sql), prepare(sql));
  try {
    return { result: run(), seen };
  } finally {
    db.prepare = prepare;
  }
}
/** 对照时读来源表头和观察记录的语句 */
const sourceReads = (seen: string[]) => seen.filter((sql) => /\b(flow_documents|stock_movements|fin_source_observations)\b/.test(sql));

/** B：新开一条只读连接全量对照（新连接没有记下的结果），回结果和读表头、观察记录的语句 */
function fullFrom(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const { result, seen } = statementsOf(db, () => scanSources(db));
    return { scan: result, reads: sourceReads(seen) };
  } finally {
    db.close();
  }
}

/** A 上做一步，接着对照：和 B 全量对照的完全一样，这一步（含对照）里 A 没读全量的表头和观察记录 */
function step(a: { path: string; store: Store }, label: string, act: () => unknown) {
  const { seen } = statementsOf(a.store.db, () => {
    act();
    return scanSources(a.store.db);
  });
  const full = fullFrom(a.path);
  assert.deepEqual(scanSources(a.store.db), full.scan, label + '：A 接着对照和 B 全量对照不一样');
  assert.ok(full.reads.length >= 2, '全量对照读了表头和观察记录');
  assert.deepEqual(sourceReads(seen).filter((sql) => full.reads.includes(sql)), [], label + '：A 走了全量对照');
  return full.scan;
}

/** 走真实业务的一套：客户、产品、成品和纸板库存、一张订单，财务从 2026-10 启用 */
function business(store: Store) {
  const admin = owner(),
    base = businessBase(admin, store),
    { flow, ops } = base;
  const { customer, product, supplier, raw, finished } = standardRecords(base, { customer: { address: '虚构地址' } });
  newSettings(store, '2026-10');
  base.stockIn(finished, { quantity: '500', date: '2026-10-20', notes: '虚构入库' });
  base.stockIn(raw, { quantity: '500', date: '2026-10-20', notes: '虚构入库' });
  const order = base.order(customer, [base.line(product, 300)], { deliveryDate: '2026-12-30' });
  const deliver = (quantity: string) => {
    const d = flow.save('delivery', {
      date: '2026-11-02', plannedDate: '2026-11-02', customerId: customer.id,
      lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: finished.id, quantity }],
    }, admin);
    return base.check(d, { shipDate: '2026-11-02' }).id;
  };
  const arrive = (reference: string) => {
    const d = saveDoc(flow, 'arrival', {
      date: '2026-11-03', supplierId: supplier.id, reference,
      lines: [{ stockId: raw.id, item: { name: raw.name, unit: '张' }, quantity: '20' }],
    }, admin);
    return base.check(d).id;
  };
  const dm = new DataManagementService(store);
  const produce = () => {
    const task = flow.save('task', {
      date: '2026-11-04', productId: product.id, quantity: '10', unit: '只', orderIds: [order.id], plannedDate: '2026-11-04',
    }, admin);
    const d = saveDoc(flow, 'production', {
      date: '2026-11-04', taskId: task.id, productId: product.id, finishedStockId: finished.id, goodQuantity: '1', operator: '虚构',
      materials: [{ stockId: raw.id, issued: '1', returned: '0' }],
    }, admin);
    return base.check(d).id;
  };
  const remove = (id: number, inventoryPolicy: 'preserve' | 'recalculate') => {
    const doc = flow.get(id);
    const selection = { module: doc.kind, items: [{ id, version: doc.version }], inventoryPolicy };
    const service = new DatabaseMaintenanceService(store);
    const plan = service.preview(selection, admin);
    service.delete({ ...selection, requestId: randomUUID(), deletionDigest: plan.digest }, admin, 'test-binding');
  };
  const correct = (id: number, quantity: string) => {
    const v = { expectedVersion: flow.get(id).version, reason: '虚构：点错数量', lines: [{ index: 0, quantity }] };
    const plan = documentCorrections.planCorrection(store, id, v, admin);
    documentCorrections.correctDocument(store, id, { ...v, previewDigest: plan.previewDigest, requestId: randomUUID() }, admin);
  };
  const adjust = (quantity: string) => {
    const item = ops.items(true, raw.id)[0];
    ops.move(raw.id, {
      action: 'adjust', quantity, date: '2026-11-05', notes: '虚构盘点', acknowledged: true, requestId: randomUUID(), expectedVersion: item.version,
    }, admin);
  };
  const events = new FinanceEvents(store);
  const sync = () => {
    while (events.sync(maker).remaining);
  };
  return { admin, flow, ops, dm, raw, deliver, arrive, produce, remove, correct, adjust, sync };
}

/** 临时目录里建好一套业务，A 全量对照一次记下；run 做完关库、删目录 */
function withBusiness(run: (a: { path: string; store: Store }, b: ReturnType<typeof business>) => void) {
  const a = fileStore();
  try {
    const b = business(a.store);
    assert.equal(scanSources(a.store.db).unseen.length, 0, '起点：A 全量对照一次记下');
    run(a, b);
  } finally {
    a.close();
  }
}

test('确认、补扫、撤销、更正、数据管理改单：每步 A 接着对照和 B 全量对照完全一样，A 不走全量', () =>
  withBusiness((a, b) => {
    let first = 0, second = 0, third = 0;
    step(a, '确认送货、到货、完工', () => {
      first = b.deliver('50');
      second = b.deliver('30');
      third = b.deliver('20');
      b.arrive('虚构送货单-1');
      b.produce();
    });
    let scan = step(a, '财务补扫', b.sync);
    assert.deepEqual(scan.unseen, [], '补扫完都看过了');
    scan = step(a, '撤销送货单', () => b.flow.reverse(first, { version: b.flow.get(first).version, reason: '虚构：发错', acknowledged: true }, b.admin));
    assert.deepEqual(scan.unseen.map((s) => [s.kind, s.id, s.status]), [['delivery', String(first), 'reversed']]);
    step(a, '更正送货单', () => b.correct(second, '25'));
    step(a, '数据管理改单（只改说明）', () => {
      const listed = b.dm.list('delivery', b.admin).records.find((r) => r.record.id === third);
      assert.ok(listed, '数据管理列表里有这张送货单');
      b.dm.execute(command('delivery', 'update', [listed.record], { notes: '虚构备注' }), b.admin, 's');
    });
    step(a, '财务补扫', b.sync);
  }));

test('删除单据（库存改回、库存不动）：每步 A 接着对照和 B 全量对照完全一样，A 不走全量', () =>
  withBusiness((a, b) => {
    let delivery = 0, arrival = 0;
    step(a, '确认送货、到货', () => {
      delivery = b.deliver('20');
      arrival = b.arrive('虚构送货单-1');
    });
    step(a, '财务补扫', b.sync);
    step(a, '删除送货单（库存改回）', () => b.remove(delivery, 'recalculate'));
    step(a, '删除到货单（库存不动）', () => b.remove(arrival, 'preserve'));
    const scan = step(a, '财务补扫', b.sync);
    assert.deepEqual([scan.unseen, scan.missing], [[], []]);
  }));

test('盘点流水新建、改写、删除，初始化：每步 A 接着对照和 B 全量对照完全一样，A 不走全量', () =>
  withBusiness((a, b) => {
    const changes = businessChanges(a.store, b.admin);
    step(a, '新建盘点流水', () => b.adjust('3'));
    step(a, '财务补扫', b.sync);
    const [counted] = b.ops.movements({ itemId: b.raw.id, action: 'adjust' });
    assert.ok(counted, '盘点流水');
    let scan = step(a, '改写盘点流水', () => changes.reviseMovement(counted.id, { notes: '虚构改写' }));
    assert.deepEqual(scan.unseen.map((s) => [s.kind, s.id]), [['stock', counted.id]]);
    step(a, '财务补扫', b.sync);
    scan = step(a, '删除盘点流水', () => changes.removeMovements([counted.id]));
    assert.deepEqual(scan.missing.map((s) => [s.kind, s.id]), [['stock', counted.id]]);
    step(a, '财务补扫', b.sync);
    step(a, '确认一张送货单（不补扫）', () => b.deliver('10'));
    step(a, '初始化业务数据', () => new BusinessReset(a.store).execute({ scope: 'business' }, b.admin));
    step(a, '初始化后再补扫', b.sync);
  }));

test('B 写了单据（别的连接写库）：A 下次对照全量，看得到 B 写的', () => {
  const a = fileStore();
  try {
    newSettings(a.store, '2026-01');
    physical(a.store, 1, 'delivery', '2026-01-10', deliveryDoc('1'));
    assert.equal(scanSources(a.store.db).unseen.length, 1);
    const other = new Store(a.path);
    try {
      physical(other, 2, 'delivery', '2026-01-11', deliveryDoc('2'));
    } finally {
      other.close();
    }
    const { result, seen } = statementsOf(a.store.db, () => scanSources(a.store.db));
    assert.deepEqual(result.unseen.map((s) => s.id), ['1', '2']);
    assert.deepEqual(result, fullFrom(a.path).scan);
    assert.ok(sourceReads(seen).some((sql) => fullFrom(a.path).reads.includes(sql)), '别的连接写过，A 全量对照');
  } finally {
    a.close();
  }
});

test('改动漏记了：结账检查另列一步报出单号、不卡结账，日志记一行，之后改回全量对照', (t) => {
  const s = new Store(':memory:');
  try {
    newSettings(s, '2026-01');
    physical(s, 1, 'delivery', '2026-01-10', deliveryDoc('1'));
    assert.deepEqual(scanSources(s.db).unseen.map((u) => u.id), ['1'], '先对照一次记下');
    // 测试口子：拿掉单据的改动记号触发器，这以后写的单据记不上
    for (const op of ['I', 'U', 'D']) s.db.exec('DROP TRIGGER temp.trail_flow_documents_' + op);
    physical(s, 2, 'delivery', '2026-01-11', deliveryDoc('2'));
    assert.deepEqual(scanSources(s.db).unseen.map((u) => u.id), ['1'], '漏记了：只对照改过的看不到 2 号');
    const logged = t.mock.method(console, 'error', () => {});
    const check = new FinanceClosing(s).check(maker, { period: '2026-01' });
    assert.deepEqual(
      check.steps.find((step) => step.key === 'sourceScan'),
      { key: 'sourceScan', ok: false, count: 1, sources: ['FICT-2'], blocking: false },
    );
    assert.deepEqual(check.steps.find((step) => step.key === 'events'), {
      key: 'events', ok: false, count: 2, parts: [{ status: 'unsynced', count: 2 }], blocking: true,
    }, '各步按全量对照算');
    assert.equal(logged.mock.callCount(), 1);
    assert.match(String(logged.mock.calls[0].arguments[0]), /^\[财务补扫\].*FICT-2/);
    assert.deepEqual(scanSources(s.db).unseen.map((u) => u.id), ['1', '2'], '改回全量对照');
    assert.deepEqual(financeForAssistant.sourceScan(s.db), [], '再核对对得上');
    const quiet = new FinanceClosing(s).check(maker, { period: '2026-01' });
    assert.equal(quiet.steps.some((step) => step.key === 'sourceScan'), false, '对得上不列这一步');
  } finally {
    s.close();
  }
});
