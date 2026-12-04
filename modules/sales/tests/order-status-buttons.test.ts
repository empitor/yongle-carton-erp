// 订单详情上的状态按钮（modules/sales/web/record-action-lists.ts）：什么状态出现哪些按钮。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForDataManagement, type Order } from '../shared/index.js';
import { orderActions } from '../web/record-action-lists.js';

function orderLabels(status: Order['status']) {
  const idle = () => undefined;
  const lists = orderActions({
    row: { id: 1, number: 'SO-1', status },
    plan: null,
    working: false,
    localAdmin: false,
    saveStatus: idle,
    ask: idle,
    setDialog: idle,
    onEdit: idle,
    edit: { label: '编辑', onClick: idle },
  });
  return [...lists.steps, ...lists.extra, ...lists.danger].map((a) => a.label + (a.disabled ? '（不能点）' : ''));
}

test('订单详情：已确认才有退回待确认，已取消才有恢复，没取消、没发完货的才有取消订单', () => {
  const expected: Record<Order['status'], string[]> = {
    待确认: ['取消订单'],
    已确认: ['退回待确认', '取消订单'],
    生产中: ['取消订单'],
    待发货: ['取消订单'],
    已发货: [],
    已取消: ['恢复为待确认'],
  };
  for (const status of salesForDataManagement.statuses) assert.deepEqual(orderLabels(status), expected[status], status);
});
