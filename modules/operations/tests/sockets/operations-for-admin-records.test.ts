// 插座 operationsForAdmin 的助手 records.* 这一组：供应商、采购单、库存品、流水的记录适配（recordAdapters 的 records、filters）——
// 采购单按页面叫法筛、写错说清、改状态和采购单详情的按钮同一个动作、补全基础状态、汇总；库存品按种类分、按往来单位筛、存时带上种类；
// 流水补上产品、客户、供应商编号（来源单据上的交给数据管理给的 documentParties）、按编号读一笔、按库存品汇总。
// 只经出口拿插座值；全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { operationsForAdmin } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase, standardRecords } from '../../../../tests/support/business-base-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';
import { receiveLines } from '../../../../tests/support/receive-fixture.js';

/** 数据管理给的来源单据上的往来单位：这里记下问过哪些单据 */
const asked: (readonly number[])[] = [];
const { records, filters } = operationsForAdmin.recordAdapters({
  documentParties: (_store, ids) => {
    asked.push(ids);
    return new Map();
  },
});

function fixture() {
  const base = businessBase(actor);
  const parts = standardRecords(base);
  const purchase = readAs(
    base.ops.savePurchase(
      {
        supplierId: parts.supplier.id,
        orderDate: '2026-10-29',
        status: '待订货',
        lines: [{ ...parts.raw, stockItemId: parts.raw.id, quantity: '100', unitPrice: '1', priceBasis: 'quantity' }],
      },
      actor,
    ),
    { id: z.number(), version: z.number() },
  );
  const purchases = () => base.ops.views.purchases(true, purchase.id).map((p) => ({ ...p, archived: false }));
  return { base, store: base.store, ...parts, purchase, purchases };
}

test('采购单：按页面叫法筛、写错说清；改状态和采购单详情的按钮同一个动作；补全基础状态；汇总', () => {
  const f = fixture();
  try {
    const { purchases } = records;
    const [row] = f.purchases();
    assert.ok(purchases.statuses?.includes('待到货'));
    assert.deepEqual(purchases.specific?.(row, { status: '待订货' }, { status: false, pending: null, inView: null }), { status: true, pending: true, inView: null });
    assert.equal(purchases.specific?.(row, { status: '已到齐' }, { status: false, pending: null, inView: null }).status, false);
    assert.throws(() => purchases.checkStatus?.('虚构状态'), /采购单状态没有“虚构状态”。可用的状态：/);
    assert.deepEqual(purchases.candidate?.({ notes: '虚构' }, { notes: '虚构' }, row), { notes: '虚构', status: '待订货' });
    assert.ok(purchases.metrics?.([row], { store: f.store, filters: {}, page: { offset: 0, limit: 10 } }));
    const status = purchases.status;
    assert.ok(status);
    assert.deepEqual(status.current(f.store, f.purchase.id), { from: '待订货', version: f.purchase.version });
    const confirm = status.change('待订货', '已订货');
    assert.ok(confirm);
    confirm(f.store, f.purchase.id, { expectedVersion: f.purchase.version, requestId: randomUUID() }, actor);
    assert.equal(status.current(f.store, f.purchase.id)?.from, '已订货');
    assert.throws(() => confirm(f.store, f.purchase.id, { expectedVersion: f.purchase.version, requestId: randomUUID() }, actor));
    assert.equal(status.change('待订货', '全部到货'), null, '到货状态由明细派生');
    assert.equal(purchases.link({ id: f.purchase.id }), '#purchases?record=' + f.purchase.id);
    const saved = readAs(purchases.save?.(f.store, f.purchase.id, { ...row, status: '已订货', notes: '虚构', version: status.current(f.store, f.purchase.id)?.version }, { actor }), { notes: z.string() });
    assert.equal(saved.notes, '虚构');
    const cancel = status.change('已订货', '已取消');
    assert.ok(cancel);
    cancel(f.store, f.purchase.id, { expectedVersion: status.current(f.store, f.purchase.id)?.version, requestId: randomUUID(), reason: '虚构原因' }, actor);
    const reinstate = status.change('已取消', '已订货');
    assert.ok(reinstate, '已取消改回已订货也是恢复（收过货的恢复成已订货）');
    reinstate(f.store, f.purchase.id, { expectedVersion: status.current(f.store, f.purchase.id)?.version, requestId: randomUUID() }, actor);
    assert.equal(status.current(f.store, f.purchase.id)?.from, '待订货', '没收过货的恢复成待订货');
    assert.deepEqual([records.suppliers.name, records.suppliers.record], ['供应商', 'suppliers']);
    assert.match(records.suppliers.link({ id: f.supplier.id, name: f.supplier.name }), /^#suppliers\?q=/);
    assert.ok(readAs(records.suppliers.save?.(f.store, undefined, { name: '虚构助手供应商' }, { actor }), { id: z.number() }).id > 0);
  } finally {
    f.store.close();
  }
});

test('库存品：原材料、成品分开读；按往来单位筛（采购过的供应商、所属产品的客户），没给条件是 null；存时带上种类；汇总', () => {
  const f = fixture();
  try {
    const raw = records.raw_inventory,
      finished = records.finished_inventory;
    assert.deepEqual([raw.stockKind, finished.stockKind, raw.record], ['raw', 'finished', 'stock_items']);
    assert.match(raw.page ?? '', /^#warehouse\?kind=raw/);
    assert.deepEqual(raw.rows(f.store, false).map((i) => i.id), [f.raw.id]);
    assert.deepEqual(finished.rows(f.store, true, [f.raw.id, f.finished.id]).map((i) => i.id), [f.finished.id]);
    assert.deepEqual([...(raw.partyIds?.(f.store, { supplierId: f.supplier.id }) ?? [])], [f.raw.id]);
    assert.deepEqual([...(raw.partyIds?.(f.store, { customerId: f.customer.id }) ?? [])], [], '产品没定客户');
    assert.equal(raw.partyIds?.(f.store, {}), null);
    assert.deepEqual(finished.candidate?.({ name: '虚构' }, {}, undefined), { name: '虚构', kind: 'finished' });
    const item = readAs(raw.save?.(f.store, undefined, { name: '虚构助手纸板', unit: '张' }, { actor }), { kind: z.string() });
    assert.equal(item.kind, 'raw');
    assert.ok(raw.metrics?.(raw.rows(f.store, false), { store: f.store, filters: {}, page: { offset: 0, limit: 10 } }));
    assert.match(finished.link({ id: f.finished.id }), /^#warehouse\?kind=finished&/);
  } finally {
    f.store.close();
  }
});

test('流水：补上产品、客户、供应商编号，来源单据上的往来单位交给 documentParties；按编号读一笔；按库存品汇总；筛选的取值', () => {
  const f = fixture();
  try {
    asked.length = 0;
    const { movementId } = f.base.stockIn(f.finished, { quantity: '5', date: '2026-10-20' });
    const rows = records.movements.rows(f.store, false);
    assert.deepEqual(rows.map((r) => [r.id, r.productId]), [[movementId, f.product.id]]);
    assert.ok(asked.length > 0, '来源单据交给数据管理给的读法');
    assert.deepEqual(records.movements.row?.(f.store, movementId), rows[0]);
    assert.equal(records.movements.row?.(f.store, randomUUID()), undefined);
    const summary = records.movements.metrics?.(rows, { store: f.store, filters: {}, page: { offset: 0, limit: 10 } });
    assert.ok(summary && typeof summary === 'object' && 'totalGroups' in summary);
    assert.equal(summary.totalGroups, 2, '没筛的时候纸板、成品都列（结余照列）');
    assert.equal(records.movements.link({ id: movementId }), records.movements.page);
    assert.ok(filters.businessStatuses.includes('待订货'));
    assert.ok(filters.arrivalProgresses.length > 0);
    assert.deepEqual([...filters.stockKinds], ['raw', 'finished']);
    assert.ok(filters.movementDirections.length > 0);
  } finally {
    f.store.close();
  }
});

test('流水来自采购到货的：供应商按采购明细补', () => {
  const f = fixture();
  try {
    const line = { ...f.raw, stockItemId: f.raw.id, quantity: '100', unitPrice: '1', priceBasis: 'quantity' };
    const ordered = readAs(
      f.base.ops.savePurchase({ supplierId: f.supplier.id, orderDate: '2026-10-29', status: '已订货', lines: [line] }, actor),
      { id: z.number(), lines: z.array(z.object({ id: z.number() })) },
    );
    receiveLines(f.store, ordered.id, { date: '2026-10-30', items: [{ lineId: ordered.lines[0].id, quantity: '10' }] }, actor);
    assert.deepEqual(records.movements.rows(f.store, false).map((r) => [r.item_id, r.supplierId]), [[f.raw.id, f.supplier.id]]);
  } finally {
    f.store.close();
  }
});
