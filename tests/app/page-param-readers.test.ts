/**
 * 页面读地址参数只走 modules/core/shared/pages.ts 的 pageParams：共用列表页路由读取（归档页、仓储页）与登记表一致。
 */
import '../../shared/business-pages/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RecordKit } from '../../modules/core/web/index.js';
const { archivedRoute, recordRoute } = RecordKit;

test('共用记录页路由读取：归档标记、归档页搜索词与仓储筛选参数按页面登记表解析', () => {
  assert.ok(archivedRoute('#products?archived=1') && archivedRoute('#orders?scope=archived') && !archivedRoute('#orders'));
  assert.equal(recordRoute('#trash?q=' + encodeURIComponent('纸箱')).q, '纸箱', '归档页的搜索词照样带进来');
  const stock = recordRoute('#warehouse?kind=finished&zero=1&pending=1&scope=bogus');
  assert.deepEqual([stock.kind, stock.zero, stock.pending, stock.scope], ['finished', true, true, undefined]);
  assert.deepEqual(recordRoute(''), {});
});
