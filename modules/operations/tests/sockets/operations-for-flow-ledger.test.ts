// 插座 operationsForFlow 的写函数（ledger）：单据流转写流水、版本号、采购明细都经它。重写采购库存时靠这些测试判断插座有没有接对。
// 只经出口拿插座值；按订货单登记一张到货打底（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForFinanceFacts, operationsForFlow } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../../tests/support/receive-fixture.js';
import { businessChanges } from '../../../../tests/support/business-changes-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

const ledger = operationsForFlow.ledger;


test('库存数量上限：和流水表的 CHECK 一致', () => {
  assert.equal(ledger.maxUnits, 999999999999);
});

/** 一张已订货的采购单（1000 张纸板）按订货单到货 400 张 */
function world() {
  const f = flowFixture();
  const p = orderedPurchase(f, actor, ['1000']);
  const received = p.receive('400', '虚构送货单-01');
  const lineId = p.purchase.lines[0].id;
  const stock = operationsForFlow.stock(f.store);
  const arrival = must(
    operationsForFlow.sourceMovements(f.store.db, { kinds: ['flow_arrival'], ids: [String(received.arrival.id)] })[0],
    '到货流水',
  );
  return { f, p, lineId, stock, arrival, db: f.store.db };
}

test('写流水、换版本号：流水按给的前后结余写下，库存品、采购单、订货单的版本各加一', () => {
  const w = world();
  const item = w.stock.items(true, w.f.raw.id)[0];
  const id = ledger.insertMovement(w.f.store, {
    stockId: w.f.raw.id, action: 'out', delta: -100000, before: item.balanceUnits, after: item.balanceUnits - 100000,
    sourceKind: 'manual', sourceId: null, date: '2026-10-11', notes: '虚构领用', actor,
  });
  assert.equal(w.stock.balance(w.f.raw.id), item.balanceUnits - 100000);
  assert.ok(operationsForFlow.recentOutboundNotes(w.db, w.f.raw.id).includes('虚构领用'));
  ledger.touchStockItems(w.f.store, [w.f.raw.id]);
  assert.equal(w.stock.items(true, w.f.raw.id)[0].version, item.version + 1);
  const purchase = w.p.current();
  ledger.touchPurchases(w.f.store, [purchase.id], '2026-10-12T00:00:00.000Z');
  assert.deepEqual([w.p.current().version, w.p.current().updatedAt], [purchase.version + 1, '2026-10-12T00:00:00.000Z']);
  const batches = operationsForFlow.batches(w.f.store);
  const batchId = must(batches.batchIdOf(purchase.id), '订货单');
  const before = must(batches.head(batchId), '订货单').version;
  ledger.touchOrderBatch(w.f.store, batchId, '2026-10-12T00:00:00.000Z');
  assert.equal(must(batches.head(batchId), '订货单').version, before + 1);
  assert.equal(typeof id, 'string');
});

test('采购明细：关联的库存品、已到货缓存和清零，内容按库存品档案对齐，读内容', () => {
  const w = world();
  const link = () => operationsForFlow.purchaseLineLinks(w.db, { lineIds: [w.lineId] })[0].stock_item_id;
  const received = () => operationsForFlow.purchaseLineReceived(w.db, [w.p.purchase.id])[0].received_units;
  ledger.setPurchaseLineStock(w.f.store, w.lineId, null);
  assert.equal(link(), null);
  ledger.setPurchaseLineStock(w.f.store, w.lineId, w.f.raw.id);
  assert.equal(link(), w.f.raw.id);
  assert.equal(received(), 400000);
  ledger.setPurchaseLineReceived(w.f.store, w.lineId, 123000);
  assert.equal(received(), 123000);
  ledger.resetPurchaseLineReceived(w.f.store, w.lineId);
  assert.equal(received(), 0);
  const item = w.stock.items(true, w.f.raw.id)[0];
  const { unit, specification, length, width, height, dimensionUnit, material, flute, notes } = item;
  ledger.alignPurchaseLinesForStock(w.f.store, w.f.raw.id, {
    name: '虚构改名纸板', unit, specification, length, width, height, dimensionUnit, material, flute, notes,
  });
  const [doc] = operationsForFlow.purchaseLineDocuments(w.db, [w.lineId]);
  const content = ledger.readPurchaseLineDocument(doc.document, w.lineId);
  assert.deepEqual([content.name, content.unitPrice, content.priceBasis], ['虚构改名纸板', '2', 'quantity']);
});

test('流水改挂、留修订、解除采购明细关联、重算结余', () => {
  const w = world();
  ledger.relinkMovement(w.f.store, w.arrival.id, { sourceKind: 'database-maintenance', sourceId: null, orderId: null, notes: '虚构改挂' });
  const moved = must(operationsForFinanceFacts.movements(w.db, { before: '2999-12-31' }).find((m) => m.id === w.arrival.id), '流水');
  assert.deepEqual([moved.source_kind, moved.source_id, moved.notes], ['database-maintenance', null, '虚构改挂']);
  const counted = ledger.insertMovement(w.f.store, {
    stockId: w.f.raw.id, action: 'adjust', delta: 0, before: 400000, after: 400000,
    sourceKind: 'manual', sourceId: null, date: '2026-10-11', notes: '虚构盘点', actor,
  });
  const revisions = () =>
    w.db.prepare('SELECT movement_id AS id,reason FROM stock_movement_revisions ORDER BY rowid').all().map((r) => ({ ...r }));
  ledger.recordMovementRevision(w.f.store, actor, '虚构改原因', { id: counted, item_id: w.f.raw.id, notes: '虚构盘点' }, null);
  assert.deepEqual(revisions(), [{ id: counted, reason: '虚构改原因' }]);
  ledger.detachPurchaseLineMovements(w.f.store, w.lineId, actor);
  assert.deepEqual(revisions().map((r) => r.reason), ['虚构改原因', '解除采购关联']);
  businessChanges(w.f.store).reviseMovement(w.arrival.id, { delta_units: 300000 });
  assert.equal(operationsForFlow.ledgerMismatches(w.db).length, 1);
  ledger.rebalanceMovements(w.f.store, (name) => assert.fail('不该变负：' + name));
  assert.deepEqual(operationsForFlow.ledgerMismatches(w.db), []);
  assert.throws(() => {
    businessChanges(w.f.store).reviseMovement(w.arrival.id, { delta_units: -900000 });
    ledger.rebalanceMovements(w.f.store, (name) => { throw new Error('会变负：' + name); });
  }, /会变负/);
});
