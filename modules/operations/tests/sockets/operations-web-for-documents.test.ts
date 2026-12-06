// 插座 operationsWebForDocuments 的验收测试（插座在 modules/operations/web/sockets/operations-web-for-documents.ts）：只经 modules/operations/web/index.ts 拿插座值。
// 导出订货单窗排订货单、改到货安排（地址、方法、正文），存完换新版本号；订货单的一行静态渲染；排到货的草稿是纯函数。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { safeUnits } from '../../../core/shared/index.js';
import { json, signedIn, stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { operationsWebForDocuments as web } from '../../web/index.js';

const noop = () => {};

test('排订货单、改到货安排：地址、方法和正文', async () => {
  const browser = stubBrowser((url) => (url.endsWith('/api/auth/state') ? signedIn() : json(200, { id: 3, version: 2, rows: [] })));
  try {
    await web.draftOrderBatch([5, 6]);
    await web.scheduleOrderBatch({ id: 3, version: 1 }, [{ rowKey: 'r1', quantity: '10', dueDate: '2026-12-31' }]);
    const shown = browser.calls
      .filter((c) => !c.url.endsWith('/api/auth/state'))
      .map((c) => [c.init?.method ?? 'GET', c.url, c.init?.body ? (JSON.parse(String(c.init.body)) as unknown) : undefined]);
    assert.deepEqual(shown, [
      ['POST', '/api/order-batches/draft', { purchaseIds: [5, 6] }],
      ['PUT', '/api/order-batches/3/schedule', { expectedVersion: 1, schedule: [{ rowKey: 'r1', quantity: '10', dueDate: '2026-12-31' }] }],
    ]);
  } finally {
    browser.restore();
  }
});

test('存完到货安排：窗口里的批次换成服务端回的新版本，没回就照旧', () => {
  const batch = { id: 3, number: 'DH-虚构-3', version: 4 };
  assert.deepEqual(web.batchAfterSave(batch, { version: 5 }), { ...batch, version: 5 });
  assert.deepEqual(web.batchAfterSave(batch, null), batch);
});

test('订货单的一行：名称、规格和订购数量', () => {
  const html = renderToStaticMarkup(
    h(web.OrderSheetRow, {
      row: { name: '虚构纸板', specification: '虚构规格', orderedUnits: safeUnits('20', 0), unit: '张' },
      value: [],
      disabled: false,
      onChange: noop,
    }),
  );
  assert.match(html, /虚构纸板/);
  assert.match(html, /虚构规格/);
  assert.match(html, /20/);
});

test('到货安排：取出可编辑的几段、交给服务端的写法、填错时的第一句话', () => {
  const rows = [
    {
      key: 'r1',
      name: '虚构纸板',
      orderedUnits: safeUnits('10', 0),
      schedule: [
        { quantityUnits: safeUnits('4', 0), dueDate: '2026-12-20' },
        { quantityUnits: safeUnits('6', 0), dueDate: null, implicit: true },
      ],
    },
  ];
  const drafts = web.rowDrafts(rows);
  assert.deepEqual(drafts, { r1: [{ quantity: '4', dueDate: '2026-12-20' }] });
  assert.deepEqual(web.scheduleBody(drafts), [{ rowKey: 'r1', quantity: '4', dueDate: '2026-12-20' }]);
  assert.equal(web.scheduleProblem(rows, drafts), '');
  assert.equal(web.scheduleProblem(rows, { r1: [{ quantity: '4', dueDate: '' }] }), '虚构纸板：到货安排每一段都要写日期，不写日期的部分不用加。');
  assert.equal(web.scheduleProblem(rows, { r1: [{ quantity: '11', dueDate: '2026-12-20' }] }), '虚构纸板：到货安排合计比订货数量多。');
});