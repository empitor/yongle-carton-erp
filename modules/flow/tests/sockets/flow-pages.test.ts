// 插座 flowPages 的验收测试（插座在 modules/flow/web/sockets/flow-pages.ts）：只经 modules/flow/web/pages.ts 拿插座值。
// 装配和业务总览按需加载的单据页，和装配填进插槽的单据窗口：点了才下载的几个窗口等加载完再看。只渲染，不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h, type ReactNode } from 'react';
import { prerenderToNodeStream } from 'react-dom/static';
import { flowPages } from '../../web/pages.js';

const noop = () => {};

/** 渲染到点了才下载的窗口也加载完；页面从地址读参数，没有浏览器，给一个只有 hash 的替身 */
async function render(node: ReactNode, hash = '#production') {
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  try {
    const { prelude } = await prerenderToNodeStream(node);
    let html = '';
    for await (const chunk of prelude) html += String(chunk);
    return html;
  } finally {
    Reflect.deleteProperty(globalThis, 'location');
  }
}

test('单据页和仓储页：生产任务页默认看排产板，到货页有搜索和列表', async () => {
  const page = await render(h(flowPages.FlowPage, { mode: 'task' }));
  assert.match(page, /<h1>生产任务<\/h1>/);
  assert.match(page, /aria-label="排产板"/);
  const warehouse = await render(h(flowPages.WarehouseDocuments, { kind: 'arrival' }), '#warehouse');
  assert.match(warehouse, /<h1>到货<\/h1>/);
  assert.match(warehouse, /aria-label="搜索到货记录"/);
});

test('安排送货、安排生产、登记到货、更正到货单：点了才下载的窗口加载完是对应的窗口', async () => {
  assert.match(await render(h(flowPages.DeliveryPlan, { orderIds: [1], close: noop, done: noop })), /安排送货/);
  assert.match(await render(h(flowPages.TaskPlan, { orderIds: [1], close: noop, done: noop })), /安排生产/);
  assert.match(await render(h(flowPages.BatchReceive, { batchId: 3, close: noop, done: noop })), /登记到货/);
  assert.match(await render(h(flowPages.ArrivalCorrection, { id: 7, close: noop, done: noop })), /更正到货单/);
});

test('完工单的批次备注：带着单号和日期直接开编辑窗', async () => {
  const html = await render(
    h(flowPages.CompletionInfoDialog, {
      id: 9,
      version: 1,
      handler: '虚构机台',
      notes: '虚构批次备注',
      number: 'WG-虚构-9',
      date: '2026-11-03',
      close: noop,
      done: noop,
    }),
  );
  assert.match(html, /编辑 · WG-虚构-9/);
  assert.match(html, /虚构批次备注/);
});

test('采购单的到货记录：表头齐全', async () => {
  const html = await render(h(flowPages.ReceiptHistory, { receipts: [] }));
  assert.match(html, /到货日期 \/ 单号或批次/);
  assert.match(html, /更正状态 \/ 关联历史/);
});
