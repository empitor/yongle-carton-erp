// 数据管理表单的字段选项、锁定提示、普通的一格按键名猜出的控件（modules/admin/web/field-rules.ts）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_TAX_PERCENT } from '../../core/shared/index.js';
import { moneyKit } from '../../core/web/index.js';
import { salesForDataManagement } from '../../sales/shared/index.js';
import { fieldChoices, lockedReason, plainControl } from '../web/field-rules.js';

const { TAX_PERCENT_STEP } = moneyKit;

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

test('数据管理普通的一格按键名猜控件：下拉、长文字、金额、数字、日期时间各用什么框，框里的文字怎么转回存的值', () => {
  // 有选项的是下拉：能空着的多一个“未填写”，金额结算选过就不列；清空存 null
  const status = plainControl('status', '待确认', '', 'orders');
  assert.equal(status.spec.kind, 'select');
  assert.equal(status.spec.blank, '未填写');
  assert.equal(plainControl('roundingPolicy', 'exact-cents', '', 'orders').spec.blank, undefined);
  assert.equal(status.read(''), null);
  // 长文字占满一行，原样存
  assert.deepEqual(plainControl('notes', '虚构', '', 'orders').spec, { kind: 'textarea', span: 'full' });
  assert.equal(plainControl('notes', '虚构', '', 'orders').read(''), '');
  // 金额按元填：手机小数键盘、占位“元”（参考单价写“没定价就空着”），清空存空文字
  const price = plainControl('priceExact', null, '', 'products');
  assert.equal(price.spec.kind, 'text');
  assert.equal(price.spec.inputMode, 'decimal');
  assert.equal(price.spec.placeholder, '没定价就空着');
  assert.equal(price.read(''), '');
  assert.equal(price.read('1.50'), '1.50');
  assert.equal(plainControl('material', null, 'costs', 'orders').spec.placeholder, '元');
  // 订单税率留空也是数字框，带上下限和步长；数字转成数，清空存 null
  const tax = plainControl('taxRate', null, '', 'orders');
  assert.deepEqual([tax.spec.kind, tax.spec.min, tax.spec.max, tax.spec.step], ['number', 0, MAX_TAX_PERCENT, TAX_PERCENT_STEP]);
  assert.equal(tax.read('13'), 13);
  assert.equal(tax.read(''), null);
  assert.equal(plainControl('length', 10, '', 'stock_items').spec.step, 'any');
  // 日期、时间按键名，别的文字框；存的是空写“未填写”
  assert.equal(plainControl('orderDate', '2026-01-01', '', 'orders').spec.kind, 'date');
  assert.equal(plainControl('plannedTime', null, '', 'task').spec.kind, 'time');
  assert.equal(plainControl('name', null, '', 'customers').spec.placeholder, '未填写');
});
