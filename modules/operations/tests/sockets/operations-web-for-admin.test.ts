// 插座 operationsWebForAdmin 的验收测试（插座在 modules/operations/web/sockets/operations-web-for-admin.ts）：只经 modules/operations/web/index.ts 拿插座值。
// 数据管理开的出入库窗：静态渲染看画出了什么。虚构数据，不连服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { operationsWebForAdmin } from '../../web/index.js';

const noop = () => {};

test('出入库窗：标题写库存品名称和当前库存', () => {
  const html = renderToStaticMarkup(
    h(operationsWebForAdmin.MovementDialog, {
      item: { id: 1, version: 1, name: '虚构纸板', quantity: '12', unit: '张' },
      close: noop,
      saved: noop,
    }),
  );
  assert.match(html, /role="dialog"/);
  assert.match(html, /出入库 \/ 盘点 · 虚构纸板/);
  assert.match(html, /当前库存 12 张/);
});