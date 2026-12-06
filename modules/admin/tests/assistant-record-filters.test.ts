// 助手查记录、汇总的筛选条件（数据管理给助手的 records.*，modules/admin/server/assistant/records-filter.ts）：
// 给模型看的参数说明列全页面上的状态叫法，写错键时报错列出能用的键。按状态筛出来的和页面同一批见
// modules/assistant/tests/assistant-purchase-status.test.ts（经助手调 records.search）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { purchaseDisplay } from '../../operations/shared/index.js';
import { FILTER_KEYS_HINT, filterSchema } from '../server/assistant/records-filter.js';

test('给模型看的 status 参数说明列出采购单能用的每一种状态（和采购单页面同一份叫法），不用写错一次才知道', () => {
  const said = filterSchema.shape.status.description ?? '';
  for (const [, label] of purchaseDisplay.purchaseStatusOptions) assert.ok(said.includes(label), '说明里没有“' + label + '”：' + said);
});

test('筛选键写错时报错说出写错的键，并列出全部能用的键', () => {
  const r = filterSchema.safeParse({ orderId: 1 });
  assert.equal(r.success, false);
  assert.deepEqual(r.error?.issues.map((i) => i.message), ['筛选条件里没有“orderId”。' + FILTER_KEYS_HINT]);
  for (const key of Object.keys(filterSchema.shape)) assert.ok(FILTER_KEYS_HINT.includes(key), key);
});
