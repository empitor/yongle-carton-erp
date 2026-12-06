// 到货明细的单价输入（modules/flow/shared/physical-flow.ts 的 arrivalLineSchema，和采购明细共用采购库存的 priceInputSchema）：
// 只填空格当没写（单价待定），带空格的数去掉空格照收；核对窗的提示（arrivalDraftIssues）、服务端保存（documentInput）、
// 更正到货的输入都一样。纯校验、不读库。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { documentInput } from '../server/rules/validate.js';
import { arrivalDraftIssues } from '../shared/arrival-draft.js';
import { arrivalCorrectionPreviewSchema } from '../shared/flow-correction.js';
import { purchaseSchema } from '../../operations/shared/index.js';

const arrival = (unitPrice: unknown) => ({
  date: '2026-10-27',
  supplierId: 1,
  reference: '虚构送货单 XN-02',
  withoutPurchase: true,
  lines: [{ stockId: 1, quantity: '10', item: { name: '虚构纸板', unit: '张' }, unitPrice, priceBasis: 'quantity', differenceReason: '虚构无采购单' }],
});

test('到货明细单价只填空格：核对窗不报错，保存当没写（单价待定）', () => {
  assert.deepEqual(arrivalDraftIssues(arrival('   ')), []);
  const { withoutPurchase: _, ...saved } = arrival('   ');
  assert.equal(documentInput('arrival', saved).lines[0].unitPrice, null);
});

test('到货明细单价带空格的数去掉空格照收，写法不对的照样报“最多四位小数”', () => {
  const { withoutPurchase: _, ...saved } = arrival(' 2.5 ');
  assert.equal(documentInput('arrival', saved).lines[0].unitPrice, '2.5');
  assert.deepEqual(arrivalDraftIssues(arrival('2.12345')), ['第1行 · 单价：单价最多四位小数']);
});

test('和采购明细同一个口径：只填空格都当没写', () => {
  const purchase = purchaseSchema.parse({
    supplierId: 1, orderDate: '2026-10-01', status: '待订货',
    lines: [{ name: '虚构纸板', unit: '张', length: 1000, width: 800, dimensionUnit: 'mm', quantity: '10', priceBasis: 'quantity', unitPrice: '  ' }],
  });
  assert.equal(purchase.lines[0].unitPrice, null);
});

test('更正到货：单价只填空格是“没有单价”，不写是沿用原单', () => {
  const lines = arrivalCorrectionPreviewSchema.parse({
    expectedVersion: 1, reason: '虚构更正', lines: [{ index: 0, quantity: '5', unitPrice: '  ' }, { index: 1, quantity: '6' }],
  }).lines;
  assert.equal(lines[0].unitPrice, null);
  assert.equal(lines[1].unitPrice, undefined);
});
