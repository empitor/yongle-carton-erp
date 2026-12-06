// 助手的订单任务卡（modules/assistant/web/AssistantOrderTask.tsx）：导入预览里明细单价经插槽 linePrice 取识别导入的写法
// （形状在 modules/assistant/web/sockets/assistant-slots.ts，装配 src/slots.ts 填 importWebForApp.linePrice）。虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SlotProvider, type Slots } from '../../core/web/index.js';
import { importWebForApp } from '../../import/web/index.js';
import AssistantOrderTask from '../web/AssistantOrderTask.js';

const plan = {
  total: '12.50',
  customer: { mode: 'existing', name: '虚构客户' },
  products: [{ mode: 'existing', name: '虚构纸箱' }],
  order: {
    orderDate: '2026-12-01',
    deliveryDate: '2026-12-10',
    lines: [
      { productName: '虚构纸箱', quantity: 5, unitPriceExact: '2.5000' },
      { productName: '虚构隔板', quantity: 2, unitPriceCents: 123 },
      { productName: '虚构内托', quantity: 1 },
    ],
  },
  warnings: [],
};
const workflow = {
  activeId: 't1',
  tasks: [{ id: 't1', workspaceId: 'w1', fileName: '虚构订单.pdf', state: 'awaiting_confirmation', preview: { plan } }],
};
const card = () => h(AssistantOrderTask, { workflow });

test('订单任务卡的明细单价照识别导入的写法：精确单价按全站写法，只有分的换成元，没有单价写“待定”', () => {
  const slots: Slots = { linePrice: importWebForApp.linePrice };
  const html = renderToStaticMarkup(h(SlotProvider, { value: slots }, card()));
  assert.match(html, /× 2\.50 元/);
  assert.match(html, /× 1\.23 元/);
  assert.match(html, /× 待定 元/);
});

test('插槽没装上单价写法：画预览时直接报错，不另写一套', () => {
  assert.throws(() => renderToStaticMarkup(h(SlotProvider, { value: {} }, card())), /识别导入的单价写法没有装上/);
});
