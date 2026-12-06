// 订单规格与差异说明（modules/sales/shared/specification.ts）：只抄品名不算规格，对不上时说清差在哪一项。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { productSchema, salesSharedForOperations } from '../shared/index.js';
import { lineSpecification, specificationDifference } from '../shared/specification.js';

test('订单规格只写了产品名称时不拿它和库存规格比对；写了别的规格照实保留', () => {
  assert.equal(lineSpecification({ specification: '虚构纸箱A-300x200x150', productName: '虚构纸箱A-300x200x150' }), '');
  assert.equal(lineSpecification({ specification: '虚构纸箱A 300×200×150', productName: '虚构纸箱A-300x200x150' }), '', '空格、横线写法不同也算只写了名称');
  assert.equal(lineSpecification({ specification: '虚构纸箱A_1', productName: '虚构纸箱A—1' }), '', '判断照抄品名时下划线、破折号也不算差别');
  assert.equal(lineSpecification({ specification: '虚构纸箱A-300x200x150 五层', productName: '虚构纸箱A-300x200x150' }), '虚构纸箱A-300x200x150 五层');
});

test('规格差异说明：尺寸不同只说尺寸，尺寸一样说其余那段，都没写尺寸时整段对照', () => {
  const full = salesSharedForOperations.specification(
    productSchema.parse({ name: '虚构纸箱', length: 270, width: 110, height: 240, dimensionUnit: 'mm', material: 'W=A', flute: 'E' }),
  );
  assert.equal(specificationDifference('260×110×240', full), '订单明细写的是 260 × 110 × 240，产品现在是 270 × 110 × 240 mm');
  assert.equal(specificationDifference('270*110*240 五层', full), '订单明细写的是“五层”，产品现在是“W=A / E”');
  assert.equal(specificationDifference('型号A', 'K=A / B'), '订单明细写的是“型号A”，产品现在是“K=A / B”');
});
