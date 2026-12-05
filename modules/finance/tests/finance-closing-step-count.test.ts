// 结账页每一步后面的数（modules/finance/web/reports/ClosingTab.tsx 的 StepText）：数的是单据写“张”，和“业务单据”分项一样；
// 别的照写“项”。渲染成静态 HTML 看，虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import '../../../shared/business-pages/index.js';
import { StepText } from '../web/reports/ClosingTab.js';

type Step = Parameters<typeof StepText>[0]['s'];
const shown = (s: Step) =>
  renderToStaticMarkup(
    h(StepText, { s, canAck: false, canRedo: false, canHandle: false, jobs: { canAct: false, busy: false, run: async () => {} } }),
  );

test('“财务同步单据时没有漏看”数的是单据，写“2 张”，单号照列', () => {
  const html = shown({ key: 'sourceScan', ok: false, blocking: false, count: 2, sources: ['SH-20261001-001', '送货单（单号未记）'] });
  assert.match(html, /财务同步单据时没有漏看<em>2 张<\/em>/);
  assert.match(html, /SH-20261001-001/);
});

test('“业务单据”一步的总数也写“张”，和分项一样；凭证一步照写“项”', () => {
  const events = shown({ key: 'events', ok: false, blocking: true, count: 3, parts: [{ status: 'unsynced', count: 3 }] });
  assert.match(events, /<em>3 张<\/em>/);
  assert.match(events, /还没同步进财务 3 张/);
  assert.match(shown({ key: 'vouchers', ok: false, blocking: true, count: 4 }), /<em>4 项<\/em>/);
});
