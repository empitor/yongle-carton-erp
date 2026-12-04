// 客户编辑窗渲染与厂区输入框长度上限检查。虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { salesForAssistant } from '../shared/index.js';
import CustomerEditor from '../web/CustomerEditor.js';

const at = '2026-11-28T00:00:00.000Z';
const noop = () => {};
const site = { id: 7, name: '虚构东厂', contact: '', phone: '', address: '', notes: '', isDefault: true };
const customerHtml = renderToStaticMarkup(
  h(CustomerEditor, {
    value: { id: 11, version: 1, name: '虚构客户甲', contact: '', phone: '', address: '', notes: '', sites: [site], createdAt: at, updatedAt: at },
    close: noop,
    saved: noop,
  }),
);

function maxLengthOf(html: string, ariaLabel: string) {
  const tag = new RegExp('<(input|textarea)[^>]*aria-label="' + ariaLabel + '"[^>]*>').exec(html);
  assert.ok(tag, '没有读屏名是“' + ariaLabel + '”的格子');
  return Number(/maxLength="(\d+)"/.exec(tag[0])?.[1]);
}

test('客户编辑窗的厂区各格都有上限，和厂区校验收得下的最长一样', () => {
  const cells = { name: '厂区 1 名称', contact: '厂区 1 联系人', phone: '厂区 1 联系方式', address: '厂区 1 地址', notes: '厂区 1 备注' };
  for (const [key, ariaLabel] of Object.entries(cells)) {
    const n = maxLengthOf(customerHtml, ariaLabel);
    const parsed = (len: number) => salesForAssistant.customerSiteInputSchema.safeParse({ name: '虚构厂区', [key]: '箱'.repeat(len) }).success;
    assert.ok(parsed(n) && !parsed(n + 1), '“' + ariaLabel + '”页面上限 ' + n + ' 和校验对不上');
  }
});

test('客户编辑窗：“怎么联系”叫法照栏目表，新建和编辑各自独立渲染', () => {
  const idx = customerHtml.indexOf('<h3>怎么联系</h3>');
  assert.ok(idx >= 0);
  const labels = [...customerHtml.slice(idx).matchAll(/<span class="form-field-label">([^<]*)/g)].map((m) => m[1]);
  assert.deepEqual(labels.slice(0, 4), ['联系人', '联系方式', '地址', '备注']);

  const newCustomer = renderToStaticMarkup(h(CustomerEditor, { close: noop, saved: noop }));
  assert.match(newCustomer, /新建客户/);
  assert.match(newCustomer, /aria-label="客户名称"/);
  assert.match(newCustomer, /aria-label="客户地址"/);
  assert.match(newCustomer, /aria-label="客户备注"/);
  assert.match(newCustomer, /保存客户/);
  assert.doesNotMatch(newCustomer, /供应商/);

  const editCustomer = renderToStaticMarkup(
    h(CustomerEditor, {
      value: { id: 11, version: 2, name: '虚构客户甲', contact: '张工', phone: '0574-1111', address: '虚构路1号', notes: '客户备注', sites: [], createdAt: '2026-11-01', updatedAt: '2026-11-01' },
      close: noop,
      saved: noop,
    }),
  );
  assert.match(editCustomer, /编辑客户/);
  assert.match(editCustomer, /data-agent-module="customers"/);
  assert.match(editCustomer, /data-agent-record="11"/);
});
