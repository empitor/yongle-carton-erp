// 单价规则的边界（只看非负数）：报错文字、导入预览的单价写法、同价判断、改价补丁的意思（各种组合、默认参数和非文字的值），
// 数据管理改产品、订单明细单价时补丁的意思（整条带回只少一个键算点名清空，订单明细按分存、清空拒收）。虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../core/server/index.js';
import { priceToE4, samePrice } from '../../core/shared/index.js';
import { importWebForApp } from '../../import/web/index.js';
import { productSchema } from '../shared/index.js';
import { orderLinesPriceEdit, priceEdit, productPricePatch, wholeRecordWithout } from '../server/price-edit.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';

const { linePrice } = importWebForApp;

const keys = { exact: 'priceExact', cents: 'priceCents' };
const priced = { priceCents: 123, priceExact: '1.2345' };

test('单价写法不对时应该报“单价必须为非负数，最多四位小数”', () => {
  for (const bad of ['-1', '1.23456', 'abc', '']) assert.throws(() => priceToE4(bad), /^Error: 单价必须为非负数，最多四位小数$/);
});

test('导入预览的单价：精确价优先，只有整数分时按分换算，分不是整数或没有就写“待定”', () => {
  assert.equal(linePrice({ unitPriceExact: '3.5425', unitPriceCents: 100 }), '3.5425');
  assert.equal(linePrice({ unitPriceExact: null, unitPriceCents: 250 }), '2.50');
  assert.equal(linePrice({ unitPriceCents: 0 }), '0.00');
  assert.equal(linePrice({ unitPriceCents: 1.5 }), '待定');
  assert.equal(linePrice({ unitPriceExact: null, unitPriceCents: null }), '待定');
});

test('同价判断：去掉首尾空格后按数值比；格式不对或不是文字的一律不算同价', () => {
  assert.equal(samePrice(' 1.5 ', '1.5000'), true);
  assert.equal(samePrice('2', ' 2.00 '), true);
  assert.equal(samePrice('1.5', '1.5001'), false);
  assert.equal(samePrice('abc', 'abc'), false);
  assert.equal(samePrice('1.5', 1.5), false);
  assert.equal(samePrice(null, null), false);
});

test('改价补丁不传“整条带回来”时应该按只带改的字段算：没点名精确价就是没动', () => {
  assert.equal(priceEdit({ name: '虚构纸箱' }, priced, keys), 'keep');
  assert.deepEqual(productPricePatch({ name: '虚构纸箱' }, priced), {});
});

test('精确价点名为 undefined 应该算清空，点名成数字不算清空（留给保存去核对）', () => {
  assert.equal(priceEdit({ priceExact: undefined }, priced, keys), 'clear');
  assert.equal(priceEdit({ priceExact: 2 }, priced, keys), 'keep');
});

test('改价补丁的意思（priceEdit）：清空价格、按分存、照提交的存，各种组合和保存规则一致', () => {
  const cases: [string, Record<string, unknown>, Record<string, unknown> | undefined, boolean, string][] = [
    ['精确价点名 null、分没给', { priceExact: null }, priced, false, 'clear'],
    ['精确价点名空串、分没动', { priceExact: ' ', priceCents: 123 }, priced, false, 'clear'],
    ['整条带回来删掉精确价、分没动', { priceCents: 123 }, priced, true, 'clear'],
    ['精确价清空、分改了：按分', { priceExact: '', priceCents: 250 }, priced, false, 'cents'],
    ['精确价清空、分改成 0：按分（产品就是没定价）', { priceExact: null, priceCents: 0 }, priced, false, 'cents'],
    ['只点名分', { priceCents: 200 }, priced, false, 'cents'],
    ['分改了、精确价还是原来的', { priceCents: 200, priceExact: '1.2345' }, priced, false, 'cents'],
    ['分改了、精确价还是原来的（写法不同）', { priceCents: 200, priceExact: '1.5' }, { priceCents: 150, priceExact: '1.5000' }, false, 'cents'],
    ['分没动、精确价改了', { priceCents: 123, priceExact: '1.2346' }, priced, false, 'keep'],
    ['两头都改了：交给保存去核对', { priceCents: 999, priceExact: '4' }, priced, false, 'keep'],
    ['都没动', { priceCents: 123, priceExact: '1.2345' }, priced, false, 'keep'],
    ['只带别的字段的补丁没点名精确价：不算清空', { name: '虚构' }, priced, false, 'keep'],
    ['原来就没定价：清空也没什么可清', { priceExact: null }, { priceCents: 0 }, false, 'keep'],
    ['新建（没有原记录）', { priceExact: '1.5', priceCents: 150 }, undefined, false, 'keep'],
  ];
  for (const [name, patch, before, dropped, expected] of cases)
    assert.equal(priceEdit(patch, before, keys, dropped), expected, name);
  // 产品要盖到候选记录上的价格字段：清空价格是分给 0、不带精确价
  assert.deepEqual(productPricePatch({ priceExact: null }, priced), { priceExact: undefined, priceCents: 0 });
  assert.deepEqual(productPricePatch({ priceCents: 200 }, priced), { priceExact: undefined });
  assert.deepEqual(productPricePatch({ priceExact: '2' }, priced), {});
  // 盖上以后交给保存：清空的存成没定价（不是 0 元）
  const s = new Store(':memory:');
  try {
    let p = salesWrites(s).createProduct(productSchema.parse({ name: '虚构清价纸箱', priceExact: '1.2345' }));
    p = salesWrites(s).updateProduct(productSchema.parse({ ...p, ...productPricePatch({ priceExact: '' }, p) }), p.id, p.version);
    assert.deepEqual([p.priceCents, p.priceExact], [0, undefined]);
  } finally {
    s.close();
  }
});

test('数据管理改价的补丁：整条带回只少一个键算点名清空；订单明细单价清空拒收、按分存去掉旧精确价、新加的照提交的存', () => {
  // 整条带回来、唯独少了 priceExact：点名清空；只带改的字段的补丁不算
  assert.equal(wholeRecordWithout({ name: '虚构' }, { name: '虚构', priceExact: '1.5' }, 'priceExact'), true);
  assert.equal(wholeRecordWithout({ priceCents: 200 }, { name: '虚构', priceExact: '1.5' }, 'priceExact'), false);
  const before = { lines: [{ id: 7, productId: 3, productName: '虚构纸箱', unitPriceCents: 150, unitPriceExact: '1.5' }] };
  // 只改了分、精确价原样带回：按分存，带回来的旧精确价去掉
  const byCents = orderLinesPriceEdit([{ id: 7, productId: 3, unitPriceCents: 200, unitPriceExact: '1.5' }], before, before);
  assert.ok(typeof byCents[0] === 'object' && byCents[0] !== null);
  assert.equal('unitPriceExact' in byCents[0], false);
  // 精确价点名清空、分没动：拒收并说清是哪一项
  assert.throws(
    () => orderLinesPriceEdit([{ id: 7, productId: 3, productName: '虚构纸箱', unitPriceCents: 150 }], before, before),
    /第1项“虚构纸箱”：请填写单价/,
  );
  // 新加的明细照提交的存
  const fresh = { productId: 9, unitPriceCents: 300 };
  assert.deepEqual(orderLinesPriceEdit([fresh], before, before), [fresh]);
});
