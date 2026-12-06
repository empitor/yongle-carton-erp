// 标准订单投影的尺寸提醒与错误校验（modules/import/server/standard-order.ts）。内存库、临时目录、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { salesSharedForImport } from '../../sales/shared/index.js';
import { evaluateDraft } from '../shared/index.js';
import { standardOrderDraft } from '../server/standard-order.js';
import { docxFixture } from '../../../tests/support/import-fixtures.js';
import { importWorkspace, tempDir } from '../../../tests/support/order-import-fixture.js';

function analysis() {
  return {
    header: {
      buyerName: '可选资料客户（虚构）',
      supplierName: '宁波甬勒包装制品有限公司',
      orderDate: '2026-10-25',
      deliveryDate: '2026-11-01',
      currency: 'CNY',
      taxMode: '含税',
      purchaseOrderNumber: 'OPTIONAL-TEST-001',
    },
    lines: [
      {
        productName: '名称已明确的纸箱A',
        specification: '原单规格型号保持',
        notes: '包装备注保持',
        quantity: '1000',
        unit: '只',
        unitPrice: '1.3900',
      },
    ],
    warnings: [],
  };
}

test('同名产品同类补充提醒合并一次且不是红色错误，真正尺寸错误仍阻止提交', async () => {
  const store = new Store(':memory:'),
    archive = tempDir('erp-dimension-archive-'),
    f = importWorkspace(() => analysis(), { store, archiveDirectory: archive.dir });
  try {
    let uploaded = await f.upload(docxFixture(), '可选资料测试.docx');
    uploaded = await f.manager.analyze(uploaded.id, { expectedRevision: uploaded.revision, stream: false });
    const w = structuredClone(uploaded);
    const draft = w.draft;
    assert.ok(draft);
    draft.lines.push({ ...structuredClone(draft.lines[0]), id: crypto.randomUUID() });
    w.mapping = {
      customer: { mode: 'new' },
      products: Object.fromEntries(draft.lines.map((l) => [l.id, { mode: 'new' }])),
      roundingPolicy: 'exact-cents',
    };
    const projection = standardOrderDraft(store, w);
    assert.ok(projection);
    assert.deepEqual(projection.issues, []);
    assert.equal(projection.notices.filter((s) => s.includes('可后续补充')).length, 1);
    const evaluation = evaluateDraft(draft);
    assert.ok(!evaluation.issues.some((i) => i.severity === 'error'));
    // 产品资料能后补的提示只按实际要用的档案算一次（标准订单投影），识别结果自己不再按原件的字算
    assert.equal(evaluation.issues.filter((i) => i.message.includes('可后续补充')).length, 0);
    assert.equal(new Set(projection.notices).size, projection.notices.length);
    draft.lines[0].fields.length.value = '-5';
    const invalid = standardOrderDraft(store, w);
    assert.ok(invalid);
    assert.ok(invalid.issues.length);
    assert.ok(evaluateDraft(draft).issues.some((i) => i.severity === 'error' && i.message.includes('长')));
    assert.equal(
      salesSharedForImport.productNotices([
        { name: 'A', length: null },
        { name: 'A', length: null },
      ]).filter((s) => s.includes('可后续补充')).length,
      1,
    );
  } finally {
    f.close();
    store.close();
    archive.remove();
  }
});
