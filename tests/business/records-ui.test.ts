// 业务页面跨模块和装配层界面逻辑：底部提示、只读账号与搜索面板、订货单版本回写、手机卡片长字段标记。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { canEditBusiness, notify, readNotice, readOnlyNotice } from '../../modules/core/web/index.js';
import CommandPalette, { paletteActions } from '../../src/CommandPalette.js';
import { operationsWebForDocuments } from '../../modules/operations/web/index.js';

test('窗口关了但没办成：底部提示用红色说原因；原来只给文字的提示照常是办成了', () => {
  assert.deepEqual(readNotice('已安排生产'), { message: '已安排生产', tone: 'done' });
  assert.deepEqual(readNotice({ message: '没找到这张单据', tone: 'error' }), { message: '没找到这张单据', tone: 'error' });
  assert.equal(readNotice(''), null);
  assert.equal(readNotice({ tone: 'error' }), null);
  // 只是提醒（不是办成了）的口气认得出，不认识的口气按办成了
  assert.deepEqual(readNotice({ message: '关掉当前窗口后进入 AI 导入', tone: 'info' }), { message: '关掉当前窗口后进入 AI 导入', tone: 'info' });
  assert.deepEqual(readNotice({ message: '已保存', tone: 'other' }), { message: '已保存', tone: 'done' });
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'window'),
    target = new EventTarget(),
    seen: unknown[] = [];
  Object.defineProperty(globalThis, 'window', { value: target, configurable: true, writable: true });
  target.addEventListener('erp-notice', (e: Event) => seen.push(e instanceof CustomEvent ? e.detail : undefined));
  try {
    notify('核对没通过：库存不够', 'error');
    assert.deepEqual(seen.map(readNotice), [{ message: '核对没通过：库存不够', tone: 'error' }]);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'window', saved);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('只读账号：搜索面板不给新建、安排、登记这类操作，新建链接只提示一句', () => {
  type Auth = NonNullable<Parameters<typeof canEditBusiness>[0]>;
  const viewer: Auth = { actor: { id: 'v', name: '虚构只读', permissions: [] } },
    staff: Auth = { actor: { id: 's', name: '虚构业务员', permissions: ['business:edit'] } },
    superAdmin: Auth = { actor: { id: 'a', name: '虚构管理员', permissions: [], superAdminMode: true } };
  assert.equal(canEditBusiness(viewer), false);
  assert.equal(canEditBusiness(null), false);
  assert.equal(canEditBusiness(staff), true);
  assert.equal(canEditBusiness(superAdmin), true);
  assert.deepEqual(paletteActions(false), []);
  assert.ok(paletteActions(true).some((a) => a.label === '新建订单'));
  const html = renderToStaticMarkup(h(CommandPalette, { close: () => {}, canEdit: false }));
  assert.doesNotMatch(html, /新建订单|新建采购单|安排生产|安排送货|登记到货|输入“新建”/);
  assert.match(readOnlyNotice, /只能查看/);
});

test('重新导出订货单：到货安排存进批次后换成新版本，导出失败再点不会拿旧版本去存', () => {
  const batch = { id: 3, number: 'DH-虚构-3', version: 4 };
  assert.deepEqual(operationsWebForDocuments.batchAfterSave(batch, { id: 3, version: 5, rows: [] }), { ...batch, version: 5 });
  assert.deepEqual(operationsWebForDocuments.batchAfterSave(batch, null), batch);
});

test('手机卡片只把地址、备注、加工要求这类长字段标成可隐藏', () => {
  // 客户和供应商共用的列在公共件，订单产品、库存品的列在各自模块
  const list = ['modules/sales/web/record-columns.tsx', 'modules/operations/web/record-columns.tsx', 'modules/core/web/record-cells.tsx']
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  const marked = [...list.matchAll(/<td className="[^"]*\bm-long\b[^"]*">\{row\.(\w+)/g)].map((m) => m[1]).sort();
  // 只标地址、备注、加工要求这类长字段（库存备注、客户和供应商的地址和备注、产品加工要求）
  assert.deepEqual(marked, ['address', 'notes', 'notes', 'requirements']);
});
