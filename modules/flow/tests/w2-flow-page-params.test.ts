// 单据流转前端的地址参数读取与链接打开（useFlowLaunch、useWarehouseList、useWarehouseView、useFlowDesk）。
import '../../../shared/business-pages/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageParams } from '../../core/shared/index.js';
import { hashLaunch } from '../web/useFlowDesk.js';
import { linkedCompletionTask } from '../web/useFlowLaunch.js';
import { routeWarehouseScope } from '../web/useWarehouseList.js';
import { linkedDocId, linkedRow } from '../web/useWarehouseView.js';

test('#production?task= 不带 view=production 也直接打开登记完工窗', () => {
  const params = new URLSearchParams('task=29');
  assert.equal(linkedCompletionTask('task', params), 29);
  assert.equal(linkedCompletionTask('production', params), 29);
  assert.equal(linkedCompletionTask('task', new URLSearchParams('doc=29')), null);
  assert.equal(linkedCompletionTask('delivery', params), null, '到货、送货窗口不管登记完工');
});

test('已归档送货单的链接（doc=&archived=1）：进页面就看已归档，打开那一张', () => {
  const hash = '#warehouse?kind=finished&deliveries=1&doc=1&archived=1';
  assert.equal(pageParams('warehouse', hash).archived, true);
  assert.equal(routeWarehouseScope('delivery', hash), 'archived');
  assert.equal(routeWarehouseScope('delivery', '#warehouse?deliveries=1&doc=1'), 'open');
  assert.equal(routeWarehouseScope('arrival', '#warehouse?arrivals=1&state=pending'), 'open');
  assert.equal(routeWarehouseScope('arrival', '#warehouse?arrivals=1'), 'all');
  const archivedDoc = { id: 1, status: 'confirmed', lines: [] };
  const pendingDoc = { id: 2, flowId: 2, status: 'draft', pending: true, lines: [] };
  const list = { records: [pendingDoc], archivedScope: true, archivedRows: [archivedDoc] };
  assert.equal(linkedRow(1, list), archivedDoc);
  assert.equal(linkedRow(2, list), undefined, '看已归档时只在已归档的单据里找');
  assert.equal(linkedRow(2, { ...list, archivedScope: false }), pendingDoc);
});

test('到货页从地址打开的单据编号和 pageParams 一致：0x10、1e3 当作没给', () => {
  for (const hash of ['#warehouse?arrivals=1&doc=0x10', '#warehouse?arrivals=1&doc=1e3']) {
    assert.equal(pageParams('warehouse', hash).doc, undefined);
    assert.equal(linkedDocId(hash), null, hash);
  }
  assert.equal(linkedDocId('#warehouse?arrivals=1&doc=16'), 16);
  assert.equal(linkedDocId('#warehouse?kind=finished&deliveries=1&doc=5&archived=1'), 5);
  assert.equal(linkedDocId('#warehouse?arrivals=1'), null);
});

test('生产页地址里的链接参数按生产页登记表读：写坏的单据、订单编号当作没给', () => {
  assert.deepEqual(hashLaunch('#production?doc=7&edit=1'), {
    doc: '7', edit: '1', review: undefined, task: undefined, create: undefined, order: undefined,
  });
  assert.deepEqual(hashLaunch('#production?view=production&task=4'), {
    doc: undefined, edit: undefined, review: undefined, task: '4', create: undefined, order: undefined,
  });
  assert.equal(hashLaunch('#production?create=1&order=5').order, '5');
  assert.equal(hashLaunch('#production?doc=0x10').doc, undefined);
  assert.equal(hashLaunch('#production?order=012').order, undefined);
  assert.deepEqual(Object.values(hashLaunch('#trash?q=纸箱')).filter(Boolean), [], '归档页地址不带单据参数');
});
