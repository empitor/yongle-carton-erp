// 识别导入方案里的同名新产品归并（modules/import/server/import-plan.ts）：同一张订单两行新建同名产品，资料相同合成一个，不同各自确认。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { importPlan } from '../server/import-plan.js';
import { evaluateDraft } from '../shared/index.js';
import { headerFields, lineFields, orderDraftSchema, type ImportWorkspaceView } from '../shared/order-draft.js';
import { blankField } from '../server/order-form.js';

test('同一张订单两行新建同名产品：资料完全一样的合成一个、不用确认；资料不一样的各自确认', () => {
  const store = new Store(':memory:');
  try {
    const field = (value: string | null) => ({ ...blankField(), value });
    const workspace = (id: string, lines: Record<string, string>[]): ImportWorkspaceView => {
      const header: Record<string, string> = { buyerName: '虚构新客户' + id, orderDate: '2026-11-01', deliveryDate: '2026-11-10', currency: 'CNY' };
      const draft = orderDraftSchema.parse({
        header: Object.fromEntries(headerFields.map((k) => [k, field(header[k] ?? null)])),
        lines: lines.map((l, i) => ({ id: '00000000-0000-4000-8000-00000000000' + (i + 1), fields: Object.fromEntries(lineFields.map((k) => [k, field(l[k] ?? null)])) })),
        warnings: [],
      });
      const products = Object.fromEntries(draft.lines.map((l) => [l.id, { mode: 'new' as const }]));
      return { id, fileHash: 'h-' + id, fileName: id + '.xlsx', revision: 1, size: 1, createdAt: '2026-11-01', parsed: { format: 'xlsx' }, draft, evaluation: evaluateDraft(draft), mode: 'order', changes: [], canUndo: false, mapping: { customer: { mode: 'new' }, products, roundingPolicy: 'exact-cents' } };
    };
    const line = (extra: Record<string, string> = {}) => ({ productName: '虚构双胞箱', quantity: '100', unit: '只', unitPrice: '1.5', length: '300', width: '200', height: '150', dimensionUnit: 'mm', material: 'K=A', flute: 'BC', ...extra });
    const same = importPlan(store, workspace('a', [line(), line({ quantity: '50' })]), []);
    assert.deepEqual(same.confirmations, []);
    const [firstRef, secondRef] = same.products;
    assert.ok(firstRef && secondRef && 'key' in firstRef && 'key' in secondRef);
    assert.equal(firstRef.key, secondRef.key, '执行时按 key 只建一个');
    const differ = importPlan(store, workspace('b', [line(), line({ length: '400' })]), []);
    assert.deepEqual(differ.confirmations.map((c) => [c.line, c.existing.length]), [[1, 1], [2, 1]]);
    assert.match(differ.confirmations[0].existing[0], /^本单第 2 行：虚构双胞箱（400 × 200 × 150 mm/);
  } finally {
    store.close();
  }
});
