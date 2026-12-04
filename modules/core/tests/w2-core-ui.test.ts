// 基础前端的关联单据读取状态（modules/core/web/useRelatedRecord.ts、data-hooks.ts）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadStatus } from '../web/data-hooks.js';
import { currentRelated, relatedKey } from '../web/useRelatedRecord.js';

test('订单详情换了一张单：上一张单读回来的关联单据不再用，读失败也不留旧数据；同一张重读时留着', () => {
  const a = relatedKey('orders', 1),
    b = relatedKey('orders', 2);
  // useLoad 读到哪了（read）和眼前要哪张（key、refresh）合成 useLoad 给的结果
  const seen = (read: { key: string; refresh: string }, data: unknown, error: string, key: string, refresh: string) => ({
    data,
    error,
    ...loadStatus({ ...read, revision: 0 }, key, 0, refresh),
  });
  const tasks = { tasks: [{ id: 9 }] };
  assert.deepEqual(currentRelated(seen({ key: a, refresh: '1:0' }, tasks, '', a, '1:0'), true), { data: tasks, error: '' });
  // 同一张单的版本或业务版本变了：重读完之前照常显示上一次读到的，不先清空
  assert.deepEqual(currentRelated(seen({ key: a, refresh: '1:0' }, tasks, '', a, '2:1'), true), { data: tasks, error: '' });
  // 切到第二张，第一张的结果不能拿来算“下一步”
  assert.deepEqual(currentRelated(seen({ key: a, refresh: '1:0' }, tasks, '', b, '1:0'), true), { data: null, error: '' });
  // 读失败：不留旧数据，只给原因
  assert.deepEqual(currentRelated(seen({ key: b, refresh: '1:0' }, tasks, '服务暂时不可用', b, '1:0'), true), {
    data: null,
    error: '服务暂时不可用',
  });
  // 不读（不是订单、采购单，或调用方已经读好了）
  assert.deepEqual(currentRelated(seen({ key: a, refresh: '1:0' }, tasks, '', a, '1:0'), false), { data: null, error: '' });
});
