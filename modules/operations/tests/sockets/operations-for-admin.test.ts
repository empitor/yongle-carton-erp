// 插座 operationsForAdmin 的数据管理页这一组：供应商、采购单、库存品的记录适配（recordAdapters 的 managed）——编辑窗内容
// （采购单取基础状态）、目录和按往来单位搜、按采购单上存的供应商名搜、候选带供应商现在的名称、库存品列表补用没用过、存、换算尺寸。
// 读法不在适配里（数据管理接删除归档按类型读的那一份），这里按采购库存页面的读法取记录。
// 重写采购库存时靠这些测试判断插座有没有接对。只经出口拿插座值；全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { operationsForAdmin } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase, standardRecords } from '../../../../tests/support/business-base-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';

/** 流水的来源单据归单据流转，数据管理接过来；这一组用不到 */
const { managed } = operationsForAdmin.recordAdapters({ documentParties: () => new Map() });

function fixture() {
  const base = businessBase(actor);
  const records = standardRecords(base, { supplier: { name: '虚构春芳纸板厂' } });
  const purchase = readAs(
    base.ops.savePurchase(
      {
        supplierId: records.supplier.id,
        orderDate: '2026-10-29',
        status: '待订货',
        lines: [{ ...records.raw, stockItemId: records.raw.id, quantity: '100', unitPrice: '1', priceBasis: 'quantity' }],
      },
      actor,
    ),
    { id: z.number(), version: z.number(), number: z.string() },
  );
  return { base, store: base.store, ...records, purchase };
}

test('purchases：编辑窗取它自己定的状态；目录按单号；按供应商现在的名称、单上存的供应商名找；候选带供应商现在的名称', () => {
  const f = fixture();
  try {
    const [read] = f.base.ops.views.purchases(true, f.purchase.id);
    assert.equal(managed.purchases.input(read).status, '待订货');
    assert.equal(managed.purchases.parse({ ...managed.purchases.input(read) }).supplierId, f.supplier.id);
    assert.deepEqual(managed.purchases.index(f.store), [{ id: f.purchase.id, label: f.purchase.number }]);
    const parties = { customers: new Set<number>(), suppliers: new Set([f.supplier.id]) };
    assert.deepEqual(managed.purchases.byParty?.(f.store, parties, [f.purchase.id]), [f.purchase.id]);
    assert.deepEqual(managed.purchases.storedNames?.(f.store, '春芳'), [f.purchase.id]);
    assert.deepEqual(managed.purchases.storedNames?.(f.store, '没有这家'), []);
    assert.equal(managed.purchases.party?.of(read), f.supplier.id);
    assert.deepEqual([...(managed.purchases.party?.names(f.store, [f.supplier.id]) ?? [])], [[f.supplier.id, '虚构春芳纸板厂']]);
    assert.deepEqual(managed.suppliers.index(f.store), [{ id: f.supplier.id, label: '虚构春芳纸板厂' }]);
  } finally {
    f.store.close();
  }
});

test('stock_items：列表补用没用过（有流水是 moved，只被采购明细引用是 referenced，没用过是 null）；成品按所属产品的客户找', () => {
  const f = fixture();
  try {
    const unused = f.base.raw({ name: '虚构没用过的纸板' });
    f.base.stockIn(f.finished, { quantity: '3', date: '2026-10-20' });
    const items = f.base.ops.views.items(true, [f.raw.id, f.finished.id, unused.id]);
    const shown = managed.stock_items.shown?.(f.store, items) ?? [];
    assert.deepEqual(new Map(shown.map((i) => [i.id, i.usage])), new Map([[f.raw.id, 'referenced'], [f.finished.id, 'moved'], [unused.id, null]]));
    assert.equal(managed.stock_items.input(items[0]).name, items[0].name);
    assert.deepEqual(managed.stock_items.index(f.store).map((r) => r.id).sort(), [f.raw.id, f.finished.id, unused.id].sort());
    const owned = f.base.product({ name: '虚构客户纸箱', customerId: f.customer.id });
    const finished = f.base.finished(owned, { name: '虚构客户成品' });
    const parties = { customers: new Set([f.customer.id]), suppliers: new Set<number>() };
    assert.deepEqual(managed.stock_items.byParty?.(f.store, parties, [f.raw.id, f.finished.id, finished.id]), [finished.id]);
    assert.equal(managed.stock_items.dimensions?.unit('mm'), 'mm');
    assert.equal(managed.stock_items.dimensions?.convert(2, 'cm', 'mm'), 20);
  } finally {
    f.store.close();
  }
});

test('save：供应商、采购单、库存品交给采购库存自己的保存（新建不给编号，改给编号）', () => {
  const f = fixture();
  try {
    const how = { actor, origin: 'management-ui' } as const;
    const supplier = managed.suppliers.save(f.store, how, undefined, { name: '虚构新供应商' }, {});
    const renamed = managed.suppliers.save(f.store, how, supplier.id, { name: '虚构改名供应商', version: supplier.version }, {});
    assert.deepEqual([renamed.id, renamed.name], [supplier.id, '虚构改名供应商']);
    assert.equal(managed.suppliers.input(renamed).name, '虚构改名供应商');
    assert.equal(managed.suppliers.parse({ name: '虚构' }).name, '虚构');
    const item = managed.stock_items.save(f.store, how, undefined, { name: '虚构新纸板', kind: 'raw', unit: '张' }, {});
    assert.equal(item.kind, 'raw');
    assert.equal(managed.stock_items.parse({ name: '虚构', kind: 'raw', unit: '张' }).kind, 'raw');
    const [before] = f.base.ops.views.purchases(true, f.purchase.id);
    const saved = managed.purchases.save(f.store, how, f.purchase.id, { ...managed.purchases.input(before), notes: '虚构备注', version: before.version }, {});
    assert.equal(saved.notes, '虚构备注');
  } finally {
    f.store.close();
  }
});
