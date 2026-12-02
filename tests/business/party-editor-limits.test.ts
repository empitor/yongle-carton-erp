// 客户、厂区、供应商、产品编辑窗（modules/sales/web/CustomerEditor.tsx、CustomerSites.tsx、SupplierEditor.tsx、party-fields.tsx、
// ProductEditor.tsx）的长度上限只一处：输入框上不写字面数，取 modules/core/shared/domain.ts 的 textRules.limits 和名称上限（校验用的同一份）；
// 厂区各格也有上限（超长的打不进去，不用等保存时被服务端拒）；“怎么联系”一节的叫法照栏目表。虚构数据，渲染成 HTML。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import CustomerEditor from '../../modules/sales/web/CustomerEditor.js';
import SupplierEditor from '../../modules/operations/web/SupplierEditor.js';
import { salesForAssistant } from '../../modules/sales/shared/index.js';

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
const supplierHtml = renderToStaticMarkup(h(SupplierEditor, { close: noop, saved: noop }));

/** 读屏名是这一句的输入框（或多行框）上写的长度上限；没写是 NaN */
function maxLengthOf(html: string, ariaLabel: string) {
  const tag = new RegExp('<(input|textarea)[^>]*aria-label="' + ariaLabel + '"[^>]*>').exec(html);
  assert.ok(tag, '没有读屏名是“' + ariaLabel + '”的格子');
  return Number(/maxLength="(\d+)"/.exec(tag[0])?.[1]);
}

test('档案编辑窗的输入框上限不写字面数，只取校验那一份', () => {
  const files = ['sales/CustomerEditor', 'operations/SupplierEditor', 'sales/CustomerSites', 'sales/party-fields', 'sales/ProductEditor'].map(
    (name) => {
      const [module, component] = name.split('/');
      return 'modules/' + module + '/web/' + component + '.tsx';
    },
  );
  const source = (file: string) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
  const literal = files.filter((file) => /maxLength=(\{\s*\d|"\d)/.test(source(file)));
  assert.deepEqual(literal, []);
});

test('客户编辑窗的厂区各格都有上限，和厂区校验收得下的最长一样', () => {
  const cells = { name: '厂区 1 名称', contact: '厂区 1 联系人', phone: '厂区 1 联系方式', address: '厂区 1 地址', notes: '厂区 1 备注' };
  for (const [key, ariaLabel] of Object.entries(cells)) {
    const n = maxLengthOf(customerHtml, ariaLabel);
    const parsed = (len: number) => salesForAssistant.customerSiteInputSchema.safeParse({ name: '虚构厂区', [key]: '箱'.repeat(len) }).success;
    assert.ok(parsed(n) && !parsed(n + 1), '“' + ariaLabel + '”页面上限 ' + n + ' 和校验对不上');
  }
});

test('“怎么联系”一节和备注的叫法照栏目表：联系人、联系方式、地址、备注', () => {
  for (const html of [customerHtml, supplierHtml]) {
    const at = html.indexOf('<h3>怎么联系</h3>');
    assert.ok(at >= 0);
    const labels = [...html.slice(at).matchAll(/<span class="form-field-label">([^<]*)/g)].map((m) => m[1]);
    assert.deepEqual(labels.slice(0, 4), ['联系人', '联系方式', '地址', '备注']);
  }
});
