// 插座 flowParts 的验收测试（插座在 modules/flow/web/sockets/flow-parts.ts）：只经 modules/flow/web/index.ts 拿插座值。
// 识别导入、数据管理嵌的单据窗口：到货表单、核对入库窗、更正窗、只改说明的编辑窗。只渲染，不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { flowViewSchema } from '../../shared/index.js';
import { flowParts } from '../../web/index.js';

const noop = () => {};
const doc = flowViewSchema('arrival').parse({
  id: 7,
  number: 'DH-虚构-7',
  status: 'draft',
  version: 2,
  actorName: '虚构经办人',
  createdAt: '2026-11-01T02:00:00.000Z',
  updatedAt: '2026-11-01T02:00:00.000Z',
  archived: false,
  kind: 'arrival',
  date: '2026-11-01',
  supplierId: 3,
  reference: 'SD-虚构-1',
  lines: [{ item: { name: '虚构E三层' }, quantity: '100' }],
});

test('到货表单：选供应商、填送货单号、整单备注', () => {
  const html = renderToStaticMarkup(
    h(flowParts.FlowEditor, {
      kind: 'arrival',
      value: { kind: 'arrival', sourceId: null, supplierId: null, reference: '', date: '2026-12-01', notes: '虚构备注', lines: [] },
      change: noop,
      data: { items: [], suppliers: [] },
    }),
  );
  assert.match(html, /供应商/);
  assert.match(html, /aria-label="整单备注"[^>]*>虚构备注<\/textarea>/);
});

test('核对入库窗：标题带单号，忙的时候确认按钮不能点', () => {
  const props = {
    kind: 'arrival' as const,
    preview: { changes: [], warnings: [], lines: [], document: doc, previewDigest: 'digest-1', sourceHash: null },
    data: {},
    ready: true,
    error: '',
    close: noop,
    confirm: noop,
  };
  const html = renderToStaticMarkup(h(flowParts.FlowReviewDialog, { ...props, busy: false }));
  assert.match(html, /role="dialog"/);
  assert.match(html, /核对入库 · DH-虚构-7/);
  const busy = renderToStaticMarkup(h(flowParts.FlowReviewDialog, { ...props, busy: true }));
  assert.match(busy, /<button[^>]*disabled=""[^>]*>[^<]*(确认|入库)/);
});

test('更正窗：按单据种类叫“更正××单”，打开先读这张单据', () => {
  const html = renderToStaticMarkup(h(flowParts.CorrectionDialog, { id: 7, kind: 'delivery', close: noop, done: noop }));
  assert.match(html, /role="dialog"/);
  assert.match(html, /更正送货单/);
});

test('只改说明的编辑窗：到货单能改到货时间和备注，没改时保存不能点', () => {
  const html = renderToStaticMarkup(
    h(flowParts.DocumentInfoDialog, {
      doc: { id: 7, kind: 'arrival', number: 'DH-虚构-7', version: 2, date: '2026-11-01', notes: '虚构备注' },
      close: noop,
      saved: noop,
    }),
  );
  assert.match(html, /编辑 · DH-虚构-7/);
  assert.match(html, /aria-label="到货时间"/);
  assert.match(html, /aria-label="备注"[^>]*>虚构备注<\/textarea>/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>保存<\/button>/);
});
