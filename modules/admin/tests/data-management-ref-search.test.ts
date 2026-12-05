// 数据管理编辑窗打开时补读哪些当前选着的关联记录（modules/admin/web/useRecordRefs.ts 的 currentRefIds）：
// 订单、生产任务、采购单只读最新的一页，当前选着的要按编号补读，不然下拉里显示“已找不到”。纯数据。
import assert from 'node:assert/strict';
import test from 'node:test';
import { currentRefIds } from '../web/useRecordRefs.js';

test('编辑窗按字段找当前选着的订单、生产任务（明细里的、一组编号的也算），档案类不补读', () => {
  assert.deepEqual(currentRefIds({ productId: 3, orderIds: [5, 6], notes: '' }, null), { orders: [5, 6] });
  assert.deepEqual(currentRefIds({ taskId: 9, productId: 3, inputs: [{ stockId: 2 }] }, null), { task: [9] });
  assert.deepEqual(
    currentRefIds({ customerId: 1, lines: [{ orderId: 7, orderLineId: 70 }, { orderId: 7 }, { orderId: null }] }, null),
    { orders: [7] },
  );
  assert.deepEqual(currentRefIds({ customerId: 1, lines: [{ productId: 2 }] }, null), {});
});

test('到货单的采购明细按列表给的 purchaseIds 补读所在的采购单', () => {
  assert.deepEqual(
    currentRefIds({ supplierId: 1, lines: [{ purchaseLineId: 11 }] }, { id: 4, version: 1, purchaseIds: [8] }),
    { purchases: [8] },
  );
});
