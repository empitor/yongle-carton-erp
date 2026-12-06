// 按批导入（页面的批量导入窗）：同一批前面那份刚建的产品，后一份资料完全一样（都没写尺寸）的直接用它；
// 这批之前就有的同名产品照旧问人。内存库、临时目录、虚构数据，模型替身直接交回填好的表。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../../core/server/index.js';
import { ImportExecutionService } from '../server/import-execution.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { testImports } from '../../../tests/support/order-import-fixture.js';
import { imageFixture } from '../../../tests/support/import-fixtures.js';
import { fakeAiSettings } from '../../../tests/support/fake-deepseek.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';

const actor = pageActor({ id: 'batch-editor', name: '虚构业务员', permissions: ['business:edit', 'import:execute'] });
const PRODUCT = '虚构无尺寸箱';
/** 模型替身交回的表：一行产品（默认没写尺寸、材质，extra 补别的栏），采购单号每份不同 */
let purchaseOrder = 'BATCH-A';
let extra: Record<string, string> = {};
const form = () => ({
  header: {
    buyerName: '虚构批量买方',
    orderDate: '2026-10-25',
    deliveryDate: '2026-11-01',
    purchaseOrderNumber: purchaseOrder,
    currency: 'CNY',
    taxRate: '13',
    taxMode: '含税',
  },
  lines: [{ productName: PRODUCT, quantity: '100', unit: '只', unitPrice: '1.2', ...extra }],
  warnings: [],
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'erp-import-batch-')),
    store = new Store(':memory:'),
    { settings } = fakeAiSettings({ chat: () => form() }),
    manager = testImports({ directory: join(dir, 'imports'), settings, store }),
    execution = new ImportExecutionService(store, manager);
  /** 识别好一份（采购单号 po，明细那行另外的栏 more） */
  const draft = async (po: string, more: Record<string, string> = {}) => {
    purchaseOrder = po;
    extra = more;
    const w = (await manager.upload(Buffer.concat([imageFixture(), Buffer.from(po)]), po + '.png')).workspace;
    return manager.analyze(w.id, { expectedRevision: w.revision, stream: false });
  };
  /** 按这一批前面导入了的几份预览、导入 */
  const importOne = async (w: { id: string; revision: number }, batch: string[]) => {
    const preview = await execution.preview(w.id, { expectedRevision: w.revision, batch }, actor);
    await execution.execute(
      w.id,
      { expectedRevision: w.revision, previewDigest: preview.previewDigest, acknowledged: true, distinctProducts: [], batch },
      actor,
    );
    return preview;
  };
  return {
    store,
    execution,
    draft,
    importOne,
    close() {
      manager.close();
      settings.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('同一批：前一份刚建的没尺寸的产品，后一份资料完全一样的直接用它，不再问', async () => {
  const f = fixture();
  try {
    const a = await f.draft('BATCH-A'),
      b = await f.draft('BATCH-B');
    await f.importOne(a, []);
    const made = salesWrites(f.store).products().filter((p) => p.name === PRODUCT);
    assert.equal(made.length, 1);
    const preview = await f.importOne(b, [a.id]);
    const ref = preview.plan.products[0];
    assert.equal(ref.mode, 'existing');
    assert.equal(ref.mode === 'existing' && ref.id, made[0].id);
    assert.deepEqual(preview.plan.confirmations, []);
    assert.equal(salesWrites(f.store).products().filter((p) => p.name === PRODUCT).length, 1);
    assert.equal(salesWrites(f.store).orders().length, 2);
  } finally {
    f.close();
  }
});

test('不在同一批的照旧问人：没说是同一批，或同名产品是这批之前就有的', async () => {
  const f = fixture();
  try {
    const a = await f.draft('BATCH-A'),
      b = await f.draft('BATCH-B'),
      c = await f.draft('BATCH-C');
    await f.importOne(a, []);
    await assert.rejects(f.execution.preview(b.id, { expectedRevision: b.revision }, actor), /已找到产品候选/);
    // b、c 一批：同名产品是 a 那份（这批之前）建的，c 前面的 b 没导入、什么也没建
    await assert.rejects(f.execution.preview(c.id, { expectedRevision: c.revision, batch: [b.id] }, actor), /已找到产品候选/);
  } finally {
    f.close();
  }
});

test('写了尺寸的照原来按尺寸认的规则：名称尺寸相同、材质一边没写、加工要求不同，同一批里也直接用前一份刚建的', async () => {
  const f = fixture();
  try {
    const size = { length: '30', width: '20', height: '15', dimensionUnit: 'cm' };
    const a = await f.draft('BATCH-A', size),
      b = await f.draft('BATCH-B', { ...size, material: 'K=K', requirements: '虚构印刷' });
    await f.importOne(a, []);
    const made = salesWrites(f.store).products().filter((p) => p.name === PRODUCT);
    assert.equal(made.length, 1);
    const ref = (await f.importOne(b, [a.id])).plan.products[0];
    assert.equal(ref.mode === 'existing' && ref.id, made[0].id);
    assert.equal(salesWrites(f.store).products().filter((p) => p.name === PRODUCT).length, 1);
  } finally {
    f.close();
  }
});

test('同一批里尺寸只写了一部分的：资料一样也不猜，照旧问人', async () => {
  const f = fixture();
  try {
    const a = await f.draft('BATCH-A', { length: '30' }),
      b = await f.draft('BATCH-B', { length: '30' });
    await f.importOne(a, []);
    await assert.rejects(f.execution.preview(b.id, { expectedRevision: b.revision, batch: [a.id] }, actor), /已找到产品候选/);
  } finally {
    f.close();
  }
});
