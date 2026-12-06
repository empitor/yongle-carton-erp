// 交给助手的订货单（server/assistant/order-batch.ts 的 aiBatch）：给模型看的样子。经助手调用的整条路见助手的 assistant-order-batch 测试。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiBatch } from '../server/assistant/order-batch.js';

test('订货单给模型看的样子：行号从 1 开始、数量写成文本、不露行键', () => {
  const view = aiBatch({
    id: 4,
    number: 'DH-虚构-1',
    version: 2,
    orderDate: '2026-01-02',
    supplierId: 9,
    supplierName: '虚构供应商',
    purchases: [1],
    progress: { state: '部分到货', overdue: false, nextDue: '2026-01-09' },
    rows: [
      {
        key: 'row-key-1',
        name: '虚构纸板',
        specification: '100*200',
        unit: '张',
        unitPrice: '1.2',
        orderedUnits: 2500,
        receivedUnits: 1000,
        remainingUnits: 1500,
        schedule: [{ dueDate: '2026-01-09', quantityUnits: 1500, remainingUnits: 1500, state: 'due' }],
      },
    ],
  });
  assert.deepEqual(view.rows, [
    {
      row: 1,
      name: '虚构纸板',
      specification: '100*200',
      unit: '张',
      unitPrice: '1.2',
      ordered: '2.5',
      received: '1',
      remaining: '1.5',
      schedule: [{ dueDate: '2026-01-09', quantity: '1.5', remaining: '1.5', state: 'due' }],
    },
  ]);
  assert.equal(JSON.stringify(view).includes('row-key-1'), false);
  assert.equal(view.state, '部分到货');
  assert.equal(view.url, '#warehouse?arrivals=1');
});
