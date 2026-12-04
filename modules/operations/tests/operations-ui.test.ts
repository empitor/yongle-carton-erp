// 采购库存前端通用组件与供应商编辑窗测试：仓库导航、供应商保存版本校验、联系栏叫法、成品规格去重。虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SupplierEditor from '../web/SupplierEditor.js';
import WarehouseNavigation from '../web/WarehouseNavigation.js';
import { specWithoutMaterial } from '../web/record-rows.js';
import { saveSupplier } from '../web/supplier-api.js';
import { json, signedIn, stubBrowser } from '../../../tests/support/browser-fixture.js';

const versionOf = (body: unknown) =>
  typeof body === 'object' && body !== null && 'version' in body ? body.version : undefined;

test('仓库每次只选中一个视图：库存页只剩原材料/成品分段', () => {
  for (const view of ['raw', 'finished'] as const) {
    const html = renderToStaticMarkup(h(WarehouseNavigation, { view, onChange: () => {} }));
    assert.equal((html.match(/aria-selected="true"/g) || []).length, 1);
    assert.ok(html.includes('原材料') && html.includes('成品'));
    assert.ok(!html.includes('出入库流水'));
  }
});

test('供应商编辑窗开着时别人改了同一条：拿打开时的表单保存，带的是打开时的版本，回 409', async () => {
  const sent: unknown[] = [];
  const browser = stubBrowser((url, init) => {
    if (url === '/api/auth/state') return signedIn();
    const body: unknown = JSON.parse(String(init?.body));
    sent.push(body);
    return versionOf(body) === 2 ? json(200, body) : json(409, { message: '记录已被其他页面修改，请刷新后重试' });
  });
  try {
    const supplier = { id: 9, version: 1, name: '虚构供应商', contact: '', phone: '', address: '', notes: '' };
    await assert.rejects(saveSupplier(supplier.id, { ...supplier, name: '我改的供应商' }), { status: 409 });
    assert.deepEqual(
      browser.calls.filter((c) => c.url !== '/api/auth/state').map((c) => [c.init?.method, c.url]),
      [['PUT', '/api/suppliers/9']],
    );
    assert.deepEqual(sent.map(versionOf), [1]);
  } finally {
    browser.restore();
  }
});

test('供应商编辑窗：“怎么联系”叫法照栏目表，新建和编辑各自独立渲染', () => {
  const noop = () => {};
  const html = renderToStaticMarkup(h(SupplierEditor, { close: noop, saved: noop }));
  const at = html.indexOf('<h3>怎么联系</h3>');
  assert.ok(at >= 0);
  const labels = [...html.slice(at).matchAll(/<span class="form-field-label">([^<]*)/g)].map((m) => m[1]);
  assert.deepEqual(labels.slice(0, 4), ['联系人', '联系方式', '地址', '备注']);

  const newSupplier = renderToStaticMarkup(h(SupplierEditor, { quick: true, close: noop, saved: noop }));
  assert.match(newSupplier, /新建供应商/);
  assert.match(newSupplier, /保存后直接选进当前单据，已填的内容保留/);
  assert.match(newSupplier, /aria-label="供应商名称"/);
  assert.match(newSupplier, /aria-label="供应商地址"/);
  assert.match(newSupplier, /aria-label="供应商备注"/);
  assert.match(newSupplier, /保存供应商/);
  assert.doesNotMatch(newSupplier, /客户/);

  const editSupplier = renderToStaticMarkup(
    h(SupplierEditor, {
      value: { id: 22, version: 3, name: '虚构纸板厂', contact: '李工', phone: '0574-2222', address: '虚构路2号', notes: '供应商备注', createdAt: '2026-11-01', updatedAt: '2026-11-01' },
      close: noop,
      saved: noop,
    }),
  );
  assert.match(editSupplier, /编辑供应商/);
  assert.match(editSupplier, /data-agent-module="suppliers"/);
  assert.match(editSupplier, /data-agent-record="22"/);
});

test('成品库存的材质、楞型不重复：规格说明里已有的段，列表规格列去掉，详情页头不再接一遍', () => {
  const finished = { specification: '420 × 320 × 300 mm / K=A / BC / 四色印刷，钉箱', material: 'K=A', flute: 'BC' };
  assert.equal(specWithoutMaterial(finished), '420 × 320 × 300 mm / 四色印刷，钉箱');
  assert.equal(specWithoutMaterial({ specification: 'K=A/BE 1400×1100', material: 'K=A', flute: 'BE' }), 'K=A/BE 1400×1100');
  assert.equal(specWithoutMaterial({ specification: '', material: 'K=A', flute: 'BC' }), '');
});
