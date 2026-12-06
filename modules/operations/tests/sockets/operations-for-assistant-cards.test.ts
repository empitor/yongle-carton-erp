// 插座 operationsForAssistant 的 cards：确认卡片上采购单、库存品、供应商、订货单怎么写——读一条、标题、新建的标题、
// 每行、库存从多少变成多少、到货安排和登记到货、版本号、人能改的字段。重写采购库存时靠这些测试判断插座有没有接对。
// 全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import { operationsForAssistant } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase, standardRecords } from '../../../../tests/support/business-base-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';
import { cardOf, contextOf, planBatch, readBatch } from './operations-for-assistant-run.js';

/** 标准的几条记录，加一张已订货 1000 张纸板的采购单 */
function fixture() {
  const base = businessBase(actor);
  const records = standardRecords(base);
  const purchase = () =>
    base.ops.savePurchase({
      supplierId: records.supplier.id, orderDate: '2026-11-01', expectedDate: null, status: '已订货', notes: '',
      lines: [{ ...records.raw, stockItemId: records.raw.id, quantity: '1000', unitPrice: '1.2', priceBasis: 'quantity' }],
    }, actor);
  return { base, store: base.store, ...records, purchase };
}
/** 按这种卡片的读法读一条，读不到报错 */
function read(store: Store, kind: string, id: number) {
  const row = cardOf(kind).read(contextOf(store), id, actor);
  if (!row) throw new Error('读不到 ' + kind + ' ' + id);
  return row;
}
const versions = z.array(z.looseObject({ id: z.number() }));
const ids = (rows: unknown) => versions.parse(rows).map((r) => r.id);

test('卡片目录：采购单、库存品、供应商、订货单；采购单按供应商和明细认，库存品按原材料、成品认；人能改的字段照参数结构', () => {
  assert.deepEqual(operationsForAssistant.cards.map((c) => c.kind), ['purchases', 'stock_items', 'suppliers', 'order_batch']);
  assert.deepEqual(operationsForAssistant.cards.map((c) => c.archivedAs), [undefined, undefined, undefined, undefined]);
  assert.equal(cardOf('purchases').owns?.({ supplierId: 1, lines: [] }), true);
  assert.equal(cardOf('purchases').owns?.({ customerId: 1, lines: [] }), false);
  assert.equal(cardOf('stock_items').owns?.({ kind: 'raw' }), true);
  assert.equal(cardOf('stock_items').owns?.({ kind: 'finished' }), true);
  assert.equal(cardOf('stock_items').owns?.({ kind: 'delivery' }), false);
  assert.equal(cardOf('suppliers').owns, undefined);
  assert.ok(cardOf('purchases').editable?.top.includes('supplierId'));
  assert.ok(cardOf('purchases').editable?.lines.includes('quantity'));
  assert.ok(cardOf('stock_items').editable?.top.includes('name'));
  assert.deepEqual(cardOf('suppliers').editable?.lines, []);
  assert.equal(cardOf('order_batch').editable, undefined);
});

test('采购单卡片：读出带归档标记，标题带单号和供应商，新建的不写单号，每行写品名数量单位；版本号带单号', () => {
  const f = fixture();
  try {
    const ctx = contextOf(f.store),
      c = cardOf('purchases'),
      p = f.purchase();
    f.store.markArchived('purchases', p.id, actor.id);
    const row = read(f.store, 'purchases', p.id);
    assert.equal(row.archived, true);
    assert.equal(c.title(row), '采购单 ' + p.number + '（' + f.supplier.name + '）');
    assert.equal(c.fresh?.(ctx, row), '采购单（' + f.supplier.name + '）');
    assert.deepEqual(c.lines?.(ctx, row), [{ label: '第 1 行', value: f.raw.name + ' 1000 ' + f.raw.unit }]);
    assert.deepEqual(ids(c.versions?.(f.store)), [p.id]);
    assert.equal(c.read(ctx, p.id + 99, actor), undefined);
  } finally {
    f.store.close();
  }
});

test('库存品卡片：标题分原材料、成品，库存从多少变成多少（没变的不写），版本号带结余、可按种类', () => {
  const f = fixture();
  try {
    const ctx = contextOf(f.store),
      c = cardOf('stock_items');
    f.base.stockIn(f.raw, { quantity: '5', date: '2026-10-20' });
    assert.equal(c.title(read(f.store, 'stock_items', f.raw.id)), '原材料 ' + f.raw.name);
    assert.ok(c.title(read(f.store, 'stock_items', f.finished.id)).startsWith('成品库存 ' + f.finished.name));
    const unit = ' ' + f.raw.unit;
    assert.deepEqual(c.quantities?.(ctx, [{ item: f.raw.id, delta: 2000 }, { item: f.finished.id, delta: 0 }]), [
      { label: '库存', value: f.raw.name + '：5' + unit + ' → 7' + unit + '（加 2' + unit + '）' },
    ]);
    assert.deepEqual(ids(c.versions?.(f.store, 'finished')), [f.finished.id]);
    assert.deepEqual(ids(c.versions?.(f.store)), [f.raw.id, f.finished.id]);
  } finally {
    f.store.close();
  }
});

test('供应商卡片：读出带归档标记，标题写名称；版本号带名称', () => {
  const f = fixture();
  try {
    const c = cardOf('suppliers');
    f.store.markArchived('suppliers', f.supplier.id, actor.id);
    const row = read(f.store, 'suppliers', f.supplier.id);
    assert.equal(row.archived, true);
    assert.equal(c.title(row), '供应商 ' + f.supplier.name);
    assert.deepEqual(ids(c.versions?.(f.store)), [f.supplier.id]);
  } finally {
    f.store.close();
  }
});

test('订货单卡片：标题带供应商，连带新建时跟上每行订了多少；登记到货写已到前后和这一次，写清了改了什么', () => {
  const f = fixture();
  try {
    const ctx = contextOf(f.store),
      c = cardOf('order_batch'),
      p = f.purchase();
    const batch = readAs(readBatch(f.store, actor, 'order_batch.get', { purchaseId: p.id }), { id: z.number(), version: z.number() });
    const before = read(f.store, 'order_batch', batch.id);
    assert.equal(c.title(before), '订货单 ' + (before.number || before.id) + '（' + f.supplier.name + '）');
    assert.equal(c.fresh?.(ctx, before), '订货单（' + f.supplier.name + '）');
    assert.equal(c.brief?.(before), f.raw.name + ' 1000 ' + f.raw.unit);
    assert.equal(c.describesChanges, true);
    const receive = planBatch(f.store, actor, 'order_batch.receive', {
      id: batch.id, expectedVersion: batch.version, requestId: randomUUID(), date: '2026-11-05',
      rows: [{ row: 1, quantity: '400', rejectedQuantity: '0' }],
    });
    receive.commit();
    const lines = c.detail?.(ctx, receive.plan, before, read(f.store, 'order_batch', batch.id)) ?? [];
    assert.ok(lines.some((l) => l.label === '第 1 行（' + f.raw.name + '） 已到' && l.value.startsWith('0 → 400')), JSON.stringify(lines));
    assert.ok(lines.some((l) => l.label === '本次到货（' + f.raw.name + '）' && l.value.startsWith('实到 400')), JSON.stringify(lines));
    assert.ok(lines.some((l) => l.value === '2026-11-05'), '到货日期');
  } finally {
    f.store.close();
  }
});
