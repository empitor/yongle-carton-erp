// 业务单据页（modules/finance/web/ledger/EventsTab.tsx）按地址里的 status 选状态筛选：结账页“去处理”按类带过来。
// 概览另列的几项（优惠、利息）用财务叫法表那一份。纯函数和扫源码，虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../../shared/business-pages/index.js';
import { initialStatus } from '../web/ledger/EventsTab.js';

test('业务单据页按地址里的 status 选筛选，all 是全部，认不出的和没带的是可记账', () => {
  assert.equal(initialStatus('cost_pending'), 'cost_pending');
  assert.equal(initialStatus('difference'), 'difference');
  assert.equal(initialStatus('all'), '');
  assert.equal(initialStatus(undefined), 'ready');
  assert.equal(initialStatus('不认识'), 'ready');
  assert.equal(initialStatus(''), 'ready');
});

test('概览另列的优惠、利息用财务叫法表，不另写“给客户的优惠”这类', () => {
  const source = readFileSync('modules/finance/web/overview/OverviewPage.tsx', 'utf8');
  assert.doesNotMatch(source, /给客户的优惠|供应商给的优惠/);
  assert.match(source, /metricNames\.discountExpense/);
});
