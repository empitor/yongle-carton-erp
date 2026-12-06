// 订单日期视图（modules/sales/server/order-filter.ts 的 orderInView）：按自然月划分当前、待处理与历史视图，保留历史未完成，时间推移自动归入历史。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { monthsBefore } from '../../core/shared/index.js';
import { orderInView } from '../server/order-filter.js';

test('订单日期视图：边界包含、保留历史未完成、关闭保留时截断、时间推移自动归入历史', () => {
  const range = {
    view: 'current' as const,
    start: '2026-08-25',
    end: '2026-10-25',
    retainPending: true,
  };
  assert.equal(
    orderInView({ orderDate: '2026-08-25', status: '已发货' }, range, '2026-10-25'),
    true,
  );
  assert.equal(
    orderInView({ orderDate: '2026-08-24', status: '已发货' }, range, '2026-10-25'),
    false,
  );
  for (const status of ['待确认', '已确认', '生产中', '待发货'])
    assert.equal(orderInView({ orderDate: '2025-01-01', status }, range, '2026-10-25'), true);
  assert.equal(
    orderInView(
      { orderDate: '2026-08-24', status: '生产中' },
      { ...range, retainPending: false },
      '2026-10-25',
    ),
    false,
  );
  assert.equal(
    orderInView({ orderDate: '2026-08-24', status: '已取消' }, { view: 'history' }, '2026-10-25'),
    true,
  );
  assert.equal(
    orderInView({ orderDate: '2026-08-25', status: '已发货' }, { view: 'history' }, monthsBefore('2026-10-25', -1)),
    true,
    '时间推移自动分类，无需修改记录',
  );
});
