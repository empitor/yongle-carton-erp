// 数据管理表单的字段选项与锁定提示（modules/admin/web/field-rules.ts）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForDataManagement } from '../../sales/shared/index.js';
import { fieldChoices, lockedReason } from '../web/field-rules.js';

test('数据管理的下拉：存的值不变，显示中文，不出现“草稿”和英文代码', () => {
  const texts = (key: string, current: unknown, module?: string) =>
    (fieldChoices(key, current, module) || []).map(([, text]) => text).join('|');
  const values = (key: string, current: unknown, module?: string) =>
    (fieldChoices(key, current, module) || []).map(([value]) => value);
  assert.doesNotMatch(texts('status', '待确认', 'orders'), /草稿/);
  assert.match(texts('status', '待确认', 'orders'), /待确认/);
  assert.ok(values('status', '待确认', 'orders').includes('待确认'), '存的就是待确认');
  assert.match(texts('status', '已订货', 'purchases'), /待到货/);
  assert.match(texts('status', 'draft', 'delivery'), /待送货/);
  assert.match(texts('status', 'reversed', 'arrival'), /已撤销/);
  assert.equal(texts('kind', 'raw', 'stock_items'), '原材料|成品');
  assert.equal(texts('priceBasis', 'area'), '按平方米|按张');
  assert.doesNotMatch(texts('roundingPolicy', 'exact-cents'), /exact|half/);
  assert.doesNotMatch(texts('dimensionUnit', 'mm'), /^mm$/m);
  // 不在清单里的老值也列出来，不会一打开就被改掉
  assert.ok(values('status', '部分到货', 'purchases').includes('部分到货'));
  assert.equal(fieldChoices('notes', 'x'), null);
});

test('数据管理改已下单产品的所属客户：锁定提示与服务端共用同一句话', () => {
  const record = { id: 1, version: 1, customerId: 2, ordered: true };
  assert.equal(
    lockedReason('customerId', {}, '', { module: 'products', record, refs: null }),
    salesForDataManagement.PRODUCT_CUSTOMER_LOCKED,
  );
  assert.ok(lockedReason('customerId', {}, '', { module: 'products', record, refs: null })?.includes('已经下过单'));
});
