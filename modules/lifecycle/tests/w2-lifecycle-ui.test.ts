// 归档、恢复前端结果提示与原因合并（modules/lifecycle/web/lifecycle.ts）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinReasons, lifecycleOutcome } from '../web/lifecycle.js';

test('归档、恢复没办成：只在列表上方说一次，全没办成不写“已归档 0 种”，用危险色或提醒色', () => {
  const name = (id: number) => '虚构' + id;
  assert.deepEqual(lifecycleOutcome('archive', [{ id: 1, success: true }], name, '张').notice, '已归档 虚构1，在列表的“已归档”里能找到和恢复。');
  const none = lifecycleOutcome('archive', [{ id: 1, success: false, message: '还没核对的单据不能归档。' }], name, '张');
  assert.equal(none.problem, '虚构1 没能归档：还没核对的单据不能归档。');
  assert.equal(none.tone, 'danger');
  const some = lifecycleOutcome('restore', [{ id: 1, success: true }, { id: 2, success: false, message: '记录已修改，请刷新。' }], name, '种');
  assert.equal(some.problem, '已恢复 1 种；1 种没能恢复。虚构2：记录已修改，请刷新。');
  assert.equal(some.tone, 'warning');
  // 几条服务端原因（自带句号）连成一句：不出现“。；”“。。”，整句一个句号收尾
  const joined = joinReasons([
    '虚构水壶外箱：库存还不是零，不能归档；要删的话可以直接删除。',
    '虚构礼盒外箱：订单还没发完货，不能归档。',
  ]);
  assert.equal(joined, '虚构水壶外箱：库存还不是零，不能归档；要删的话可以直接删除；虚构礼盒外箱：订单还没发完货，不能归档。');
  assert.doesNotMatch(joined, /。；|。。|；。/);
  assert.equal(joinReasons(['虚构原因；', '  ', '虚构原因二']), '虚构原因；虚构原因二。');
  // 几条都带同一句后半句（服务端按账号补的删除说法）：只在最后说一次
  assert.equal(
    joinReasons([
      '虚构水壶外箱：库存还不是零，不能归档；要删的话可以直接删除。',
      '虚构礼盒外箱：库存还不是零，不能归档；要删的话可以直接删除。',
    ]),
    '虚构水壶外箱：库存还不是零，不能归档；虚构礼盒外箱：库存还不是零，不能归档；要删的话可以直接删除。',
  );
  assert.equal(joinReasons(['']), '');
});
