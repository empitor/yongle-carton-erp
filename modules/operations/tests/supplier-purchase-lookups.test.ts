// 下拉和供应商详情的读法（modules/operations/server/router.ts、ledger/repository.ts）：供应商列表只带有没有采购单，
// 采购单打开详情时按这一家读；单据页的采购单下拉只读待到货的，换挂到已到齐的按单号搜、按编号补读。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { purchasingFixture } from '../../../tests/business/purchasing-http-fixture.js';

type Fixture = Awaited<ReturnType<typeof purchasingFixture>>;
const supplierRows = async (f: Fixture, query = '') =>
  z.array(z.looseObject({ id: z.number(), hasPurchases: z.boolean() })).parse(await f.good('/suppliers' + query));
const purchaseRow = z.looseObject({ id: z.number(), number: z.string(), status: z.string() });
const ids = (rows: { id: number }[]) => rows.map((r) => r.id).sort((a, b) => a - b);

test('供应商列表不带采购历史，只说有没有采购单；按有没有采购单筛照旧', async () => {
  const f = await purchasingFixture();
  try {
    const p = await f.purchase();
    const idle = await f.saveSupplier({ name: '还没采购过的供应商（虚构）' });
    const rows = await supplierRows(f);
    assert.ok(rows.every((r) => !('purchaseHistory' in r)), '列表不再带每家的采购历史');
    assert.deepEqual(
      rows.map((r) => [r.id, r.hasPurchases]).sort(([a], [b]) => Number(a) - Number(b)),
      [
        [f.supplier.id, true],
        [idle.id, false],
      ],
    );
    assert.deepEqual(ids(await supplierRows(f, '?history=with')), [f.supplier.id]);
    assert.deepEqual(ids(await supplierRows(f, '?history=without')), [idle.id]);
    // 取消、归档的采购单也算有采购单
    await f.savePurchase(p.id, { expectedVersion: p.version, requestId: randomUUID(), reason: '虚构取消' }, 'cancel');
    assert.deepEqual(ids(await supplierRows(f, '?history=with')), [f.supplier.id]);
  } finally {
    await f.close();
  }
});

test('供应商详情的采购单按这一家读：只带单号、日期、状态，取消的也在；别家的不混进来；没有这家供应商回 404', async () => {
  const f = await purchasingFixture();
  try {
    const a = await f.purchase(),
      b = await f.purchase({ orderDate: '2026-10-28' });
    await f.savePurchase(b.id, { expectedVersion: b.version, requestId: randomUUID(), reason: '虚构取消' }, 'cancel');
    const other = await f.saveSupplier({ name: '别家供应商（虚构）' });
    await f.purchase({ supplierId: other.id });
    const list = z
      .array(z.object({ id: z.number(), number: z.string(), orderDate: z.string(), status: z.string(), businessStatus: z.string(), arrivalProgress: z.unknown() }).strict())
      .parse(await f.good('/suppliers/' + f.supplier.id + '/purchases'));
    assert.deepEqual(ids(list), ids([a, b]));
    assert.equal(list.find((p) => p.id === b.id)?.status, '已取消');
    assert.deepEqual(await f.good('/suppliers/' + other.id + '/purchases').then((v) => z.array(purchaseRow).parse(v).length), 1);
    assert.equal((await f.req('/suppliers/999999/purchases')).status, 404);
  } finally {
    await f.close();
  }
});

test('采购单下拉只读待到货的；已到齐的按单号搜得到（只比单号、限条数），按编号读得到', async () => {
  const f = await purchasingFixture();
  try {
    let done = await f.purchase();
    const open = await f.purchase({ lines: [f.line({ name: '另一种纸板（虚构）' })] });
    done = await f.received(done, '1000');
    assert.equal(done.status, '全部到货');
    const pending = z.array(purchaseRow).parse(await f.good('/purchases?pending=1'));
    assert.deepEqual(ids(pending), [open.id], '到齐的不在下拉里');
    // 换挂时按单号搜：这家供应商的，已到齐的也在；只按单号比，明细里的纸板名不算
    const find = async (query: string) =>
      z.object({ rows: z.array(purchaseRow) }).parse(await f.good('/purchases?withMetrics=1&page=1&sort=recent&' + query)).rows;
    assert.deepEqual(ids(await find('supplierId=' + f.supplier.id + '&number=' + done.number + '&pageSize=20')), [done.id]);
    assert.deepEqual(await find('supplierId=' + f.supplier.id + '&number=' + encodeURIComponent('另一种纸板') + '&pageSize=20'), []);
    const prefix = done.number.slice(0, 2);
    assert.equal((await find('supplierId=' + f.supplier.id + '&number=' + prefix + '&pageSize=1')).length, 1, '只回限定的条数');
    // 原来挂着的那张按编号补读
    assert.equal(purchaseRow.parse(await f.good('/purchases/' + done.id)).status, '全部到货');
  } finally {
    await f.close();
  }
});
