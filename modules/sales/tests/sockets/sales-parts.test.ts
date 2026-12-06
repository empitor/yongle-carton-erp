// 插座 salesParts 的验收测试（插座在 modules/sales/web/sockets/sales-parts.ts）：只经 modules/sales/web/index.ts 拿插座值。
// 单据流转、采购库存、识别导入嵌的订单、客户、产品小件：静态渲染看画出了什么，明细的金额和小字是纯函数。虚构数据，不连服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { salesParts } from '../../web/index.js';

const noop = () => {};
const contact = { contact: '虚构联系人', phone: '13800000000', address: '虚构路 1 号', notes: '虚构备注' };

test('尺寸单位下拉：原文单位认不出时写出原文，毫米、厘米两项', () => {
  const html = renderToStaticMarkup(h(salesParts.DimensionUnitSelect, { unit: '英寸', hasValues: true, onChange: noop }));
  assert.match(html, /aria-label="尺寸单位"/);
  assert.match(html, /单位待确认（原文：英寸）/);
  assert.match(html, /毫米（mm）/);
  assert.match(html, /厘米（cm）/);
});

test('联系方式：详情里四项照原样显示，编辑窗里的读屏名带上是谁的', () => {
  const view = renderToStaticMarkup(h(salesParts.ContactSection, { row: contact }));
  for (const text of Object.values(contact)) assert.ok(view.includes(text), text);
  const fields = renderToStaticMarkup(h(salesParts.ContactFields, { noun: '供应商', form: contact, change: noop }));
  assert.match(fields, /aria-label="联系人"/);
  assert.match(fields, /aria-label="供应商地址"/);
  assert.match(fields, /aria-label="供应商备注"/);
});

test('档案编辑窗底栏：保存提交那张表单，保存中两个按钮都不能点', () => {
  const idle = renderToStaticMarkup(h(salesParts.ArchiveFooter, { formId: 'f1', saving: false, close: noop, label: '保存供应商' }));
  assert.match(idle, /form="f1"/);
  assert.match(idle, /保存供应商/);
  assert.match(idle, /只有名称必填/);
  const saving = renderToStaticMarkup(h(salesParts.ArchiveFooter, { formId: 'f1', saving: true, close: noop, label: '保存', note: '虚构说明' }));
  assert.match(saving, /正在保存…/);
  assert.match(saving, /虚构说明/);
  assert.equal(saving.match(/disabled=""/g)?.length, 2);
});

test('产品唛头：只看的还没读到就不显示，能改的画出唛头区', () => {
  assert.equal(renderToStaticMarkup(h(salesParts.ProductMarks, { productId: 1, readOnly: true })), '');
  assert.match(renderToStaticMarkup(h(salesParts.ProductMarks, { productId: 1 })), /aria-label="产品唛头"/);
});

test('产品附属关系：附属品排在它附属的产品下面，前面画连接线，后面给读屏说附属于谁', () => {
  type Row = { id: number; parentProductId: number | null };
  const parent: Row = { id: 1, parentProductId: null },
    child: Row = { id: 2, parentProductId: 1 };
  let family: ReturnType<typeof salesParts.useRecordFamily<Row>> | undefined;
  function Probe() {
    family = salesParts.useRecordFamily('products', [parent, child], [child, parent]);
    return null;
  }
  renderToStaticMarkup(h(Probe));
  assert.ok(family);
  assert.deepEqual(family.sortedRows, [parent, child]);
  const shown = (node: ReactNode) => renderToStaticMarkup(h('div', null, node));
  assert.match(shown(family.leading(child)), /record-tree-branch is-last/);
  assert.match(shown(family.trailing(child)), /class="sr-only">附属于 其他产品/);
  assert.equal(shown(family.leading(parent)), '<div></div>');
});

test('订单明细：叫法、金额按精确单价算、算不出写“—”，产品名下面的小字分段', () => {
  assert.equal(salesParts.ORDER_LINES_TITLE, '订单明细');
  assert.equal(salesParts.orderLineAmount({ quantity: 3, unitPriceExact: '1.5' }), '4.50');
  assert.equal(salesParts.orderLineAmount({ quantity: '不是数' }), '—');
  assert.deepEqual(salesParts.orderLineExtra({ specification: '虚构规格', customerProductCode: 'A1', deliveryDate: '2026-12-31' }), [
    '虚构规格',
    '料号 A1',
    '交期 2026-12-31',
  ]);
});

test('含税口径下拉：固定三项，空着那项按给的叫法；原来写的别的说法照原样列出、叫人改选', () => {
  const blank = renderToStaticMarkup(h(salesParts.TaxModeSelect, { value: '', onChange: noop, label: '含税口径', blank: '待确认' }));
  assert.match(blank, /aria-label="含税口径"/);
  assert.match(blank, /<option value="" selected="">待确认<\/option>/);
  for (const mode of ['含税', '未税', '未明确']) assert.match(blank, new RegExp('>' + mode + '<'));
  const other = renderToStaticMarkup(h(salesParts.TaxModeSelect, { value: '不含税', onChange: noop, label: '含税口径' }));
  assert.match(other, /原来写的“不含税”（请改选）/);
  assert.doesNotMatch(other, /请选择/);
});
