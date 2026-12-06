// 插座 operationsParts 的验收测试（插座在 modules/operations/web/sockets/operations-parts.ts）：只经 modules/operations/web/index.ts 拿插座值。
// 别的模块嵌的采购库存小件：静态渲染看画出了什么；到货安排、状态颜色、按产品找成品是纯函数。虚构数据，不连服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { safeUnits } from '../../../core/shared/index.js';
import { operationsParts } from '../../web/index.js';

const noop = () => {};

test('出入库窗：标题写库存品名称和当前库存', () => {
  const html = renderToStaticMarkup(
    h(operationsParts.MovementDialog, {
      item: { id: 1, version: 1, name: '虚构纸板', quantity: '12', unit: '张' },
      close: noop,
      saved: noop,
    }),
  );
  assert.match(html, /role="dialog"/);
  assert.match(html, /出入库 \/ 盘点 · 虚构纸板/);
  assert.match(html, /当前库存 12 张/);
});

test('订货单两个按钮：默认的字和主次样式，点了才开窗口', () => {
  const receive = renderToStaticMarkup(h(operationsParts.BatchReceiveButton, { purchaseId: 3 }));
  assert.match(receive, /class="primary"[^>]*>登记到货</);
  const order = renderToStaticMarkup(h(operationsParts.OrderBatchButton, { purchaseIds: [3, 4], label: '虚构导出' }));
  assert.match(order, /class="secondary"[^>]*>虚构导出</);
  assert.doesNotMatch(receive + order, /role="dialog"/);
});

test('订货单的一行：名称、规格和订购数量', () => {
  const html = renderToStaticMarkup(
    h(operationsParts.OrderSheetRow, {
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
  const drafts = operationsParts.rowDrafts(rows);
  assert.deepEqual(drafts, { r1: [{ quantity: '4', dueDate: '2026-12-20' }] });
  assert.deepEqual(operationsParts.scheduleBody(drafts), [{ rowKey: 'r1', quantity: '4', dueDate: '2026-12-20' }]);
  assert.equal(operationsParts.scheduleProblem(rows, drafts), '');
  assert.equal(operationsParts.scheduleProblem(rows, { r1: [{ quantity: '4', dueDate: '' }] }), '虚构纸板：到货安排每一段都要写日期，不写日期的部分不用加。');
  assert.equal(operationsParts.scheduleProblem(rows, { r1: [{ quantity: '11', dueDate: '2026-12-20' }] }), '虚构纸板：到货安排合计比订货数量多。');
});

test('采购单状态颜色；库存品里只按产品取成品', () => {
  assert.equal(operationsParts.statusTone('已取消'), 'warning');
  assert.equal(operationsParts.statusTone('待到货'), 'info');
  const items = [
    { id: 1, kind: 'raw', productId: 5 },
    { id: 2, kind: 'finished', productId: 5 },
    { id: 3, kind: 'finished', productId: null },
  ];
  const byProduct = operationsParts.finishedStockByProduct(items);
  assert.equal(byProduct.get(5)?.id, 2);
  assert.equal(byProduct.size, 1);
});
