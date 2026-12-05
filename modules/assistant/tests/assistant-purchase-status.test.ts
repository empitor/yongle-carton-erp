// 助手 records.search 按状态筛采购单，和采购单页面的筛选同一个口径（modules/operations/shared/purchase-filters.ts 的 matchesPurchase）：
// 页面上的“待到货”只算已订货、还没到货的，待订货、已取消的不算。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { matchesPurchase, purchaseDisplay } from '../../operations/shared/index.js';
import { clerk, flowFixture } from '../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../tests/support/receive-fixture.js';
import { readAs } from '../../../tests/support/read-result.js';
import { filterSchema } from '../server/tools/records-filter.js';
import { toolsOf } from './assistant-support-fixture.js';

/** 六张采购单：待订货、待到货、部分到货、已到齐，没到货就取消的、到了一部分再取消的 */
function purchases() {
  const f = flowFixture();
  const cancel = (p: ReturnType<typeof orderedPurchase>) => {
    const now = p.current();
    f.ops.changePurchaseStatus(now.id, 'cancel', { expectedVersion: now.version, requestId: randomUUID(), reason: '虚构取消原因' }, clerk);
  };
  f.ops.savePurchase(
    { supplierId: f.supplier.id, status: '待订货', orderDate: '2026-10-01', lines: [{ ...f.raw, stockItemId: f.raw.id, quantity: '100', unitPrice: '2', priceBasis: 'quantity' }] },
    clerk,
  );
  orderedPurchase(f, clerk, ['100']);
  orderedPurchase(f, clerk, ['100']).receive('40', '虚构送货单-部分');
  orderedPurchase(f, clerk, ['100']).receive('100', '虚构送货单-到齐');
  cancel(orderedPurchase(f, clerk, ['100']));
  const partlyCancelled = orderedPurchase(f, clerk, ['100']);
  partlyCancelled.receive('40', '虚构送货单-取消前');
  cancel(partlyCancelled);
  return f;
}

const idsOf = (rows: { id: number }[]) => rows.map((r) => r.id).sort((a, b) => a - b);

test('records.search 按采购状态筛：页面叫法和状态值都认，筛出来的和采购单页面同一批（“待到货”不带待订货、已取消的）', () => {
  const f = purchases();
  try {
    const tools = toolsOf(f.store);
    const views = f.ops.views.purchases();
    const search = (status: string) =>
      idsOf(readAs(tools.read('records.search', { module: 'purchases', filters: { status } }, clerk), { results: z.array(z.object({ record: z.object({ id: z.number() }) })) }).results.map((r) => r.record));
    for (const [value, label] of purchaseDisplay.purchaseStatusOptions) {
      const page = idsOf(views.filter((r) => matchesPurchase(r, { status: value })));
      assert.equal(page.length, label === '已取消' ? 2 : 1, label + '：测试数据');
      assert.deepEqual(search(label), page, '页面叫法 ' + label);
      assert.deepEqual(search(value), page, '状态值 ' + value);
    }
  } finally {
    f.store.close();
  }
});

test('records.search 采购状态写了页面上没有的叫法：说清楚、列出能用的，不悄悄查出 0 条', () => {
  const f = purchases();
  try {
    assert.throws(
      () => toolsOf(f.store).read('records.search', { module: 'purchases', filters: { status: '未到货' } }, clerk),
      /采购单状态没有“未到货”。可用的状态：待订货、待到货、部分到货、已到齐、已取消/,
    );
  } finally {
    f.store.close();
  }
});

test('给模型看的 status 参数说明列出采购单能用的每一种状态（和采购单页面同一份叫法），不用写错一次才知道', () => {
  const said = filterSchema.shape.status.description ?? '';
  for (const [, label] of purchaseDisplay.purchaseStatusOptions) assert.ok(said.includes(label), '说明里没有“' + label + '”：' + said);
});
