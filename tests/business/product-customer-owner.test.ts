// “这个产品能不能给这家客户用”只在 modules/sales/shared/product-details.ts 定义一处：
// 订单保存、导入预览、标准订单、助手导入匹配四个服务端入口报同一句话；“已经下过单不能改所属客户”服务端和数据管理同一句；
// 这两句话的原文在 server/ shared/ src/ 里只出现在那一份。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { salesWrites } from '../support/sales-writes.js';
import { salesForDataManagement, orderSchema, productCustomerIssue, productSchema } from '../../modules/sales/shared/index.js';
import { emptyImportMapping } from '../../modules/import/shared/index.js';
import { createOrderWorkflowFixture, importer } from '../support/assistant-workflow-fixture.js';
import { startTestApp } from '../support/http-fixture.js';
import { imageFixture } from '../support/import-fixtures.js';
import { readAs } from '../support/read-result.js';
import { actor } from '../support/actor-fixture.js';
import { businessBase } from '../support/business-base-fixture.js';

const messageIs = (expected: string) => (e: unknown) => e instanceof Error && e.message === expected;

test('产品属别家客户：订单、导入预览、标准订单、助手导入匹配四个入口报同一句话', async () => {
  const f = createOrderWorkflowFixture();
  try {
    const buyer = salesWrites(f.store).customers()[0];
    const base = businessBase(actor, f.store);
    const other = base.customer({ name: '虚构别家客户' });
    const foreign = base.product({ name: '虚构别家专用箱', customerId: other.id });
    const expected = productCustomerIssue(foreign, buyer);
    assert.equal(expected, '这个产品是 虚构别家客户 的，要给 聊天验收客户 用请新建一份');

    const order = orderSchema.parse({
      customerId: buyer.id,
      orderDate: '2026-11-01',
      deliveryDate: '2026-11-10',
      status: '已确认',
      lines: [{ productId: foreign.id, quantity: 100, unitPriceCents: 200, unit: '只' }],
    });
    assert.throws(() => salesWrites(f.store).saveOrder(order), messageIs(expected), '订单保存');

    let w = (await f.imports.upload(imageFixture(), '虚构别家产品订单.png')).workspace;
    w = await f.imports.analyze(w.id, { expectedRevision: w.revision }, undefined, importer);
    assert.ok(w.draft, '工作区有识别内容');
    const mapping = emptyImportMapping(w.draft);
    mapping.customer = { mode: 'existing', id: buyer.id, version: buyer.version };
    for (const l of w.draft.lines) mapping.products[l.id] = { mode: 'existing', id: foreign.id, version: foreign.version };
    w = f.imports.mapping(w.id, { expectedRevision: w.revision, mapping }, importer);
    const app = await startTestApp(f.store, { imports: f.imports, execution: f.execution });
    try {
      const response = await fetch(app.api + '/ai/imports/' + w.id + '/standard-order');
      assert.equal(response.status, 200);
      assert.deepEqual(readAs(await response.json(), { issues: z.array(z.string()) }).issues, [expected], '标准订单');
    } finally {
      await app.close();
    }
    await assert.rejects(f.execution.preview(w.id, { expectedRevision: w.revision }, importer), messageIs(expected), '导入预览');

    const wf = f.manager.orderWorkflow;
    assert.ok(wf, '订单导入接上了');
    const ctx = f.ctx();
    await wf.call('order_import.attach', { workspaceId: w.id }, ctx);
    await assert.rejects(wf.call('order_import.match', { line: 1, productId: foreign.id }, ctx), messageIs(expected), '助手导入匹配');
  } finally {
    f.close();
  }
});

test('下过单的产品改所属客户：服务端和数据管理同一句话', () => {
  const f = createOrderWorkflowFixture();
  try {
    const buyer = salesWrites(f.store).customers()[0];
    const base = businessBase(actor, f.store);
    const other = base.customer({ name: '虚构另一家' });
    const p = base.product({ name: '虚构已下单箱', customerId: buyer.id });
    salesWrites(f.store).saveOrder(
      orderSchema.parse({
        customerId: buyer.id,
        orderDate: '2026-11-01',
        deliveryDate: '2026-11-10',
        status: '已确认',
        lines: [{ productId: p.id, quantity: 100, unitPriceCents: 200, unit: '只' }],
      }),
    );
    assert.throws(
      () => salesWrites(f.store).updateProduct(productSchema.parse({ ...p, customerId: other.id }), p.id, p.version),
      messageIs(salesForDataManagement.PRODUCT_CUSTOMER_LOCKED),
    );
  } finally {
    f.close();
  }
});

/** server/ shared/ src/ modules/ 下的生产代码文件（不含 modules/<模块>/tests/，相对项目根目录，正斜杠） */
function codeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = dir + '/' + e.name;
    if (e.isDirectory()) return e.name === 'tests' ? [] : codeFiles(path);
    return /\.tsx?$/.test(e.name) ? [path] : [];
  });
}

test('两句提示的原文只写在 modules/sales/shared/product-details.ts', () => {
  // 属别家客户那句的句式、下过单那句的前半、改之前的旧说法（含识别导入匹配页原来自己写的那句）
  const phrases = ['的，要给 ', '不能更改所属客户；', '用请复制一份', '请改选当前客户产品'];
  const found = ['server', 'shared', 'src', 'modules']
    .flatMap(codeFiles)
    .filter((file) => {
      const text = readFileSync(join(process.cwd(), file), 'utf8');
      return phrases.some((p) => text.includes(p));
    });
  assert.deepEqual(found, ['modules/sales/shared/product-details.ts']);
});
