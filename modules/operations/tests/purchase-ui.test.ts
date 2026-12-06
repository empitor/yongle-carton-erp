// 采购库存前端组件和规则测试：采购单路由、详情渲染、状态按钮、订料预填。虚构数据。
import '../../../shared/business-pages/index.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { pageParams } from '../../core/shared/index.js';
import { SlotProvider, type Slots } from '../../core/web/index.js';
import { flowPages } from '../../flow/web/pages.js';
import { OperationsService } from '../server/index.js';
import { purchaseBusinessStatuses } from '../shared/index.js';
import { PurchaseDetails } from '../web/PurchaseDetails.js';
import { routePurchaseEditor } from '../web/PurchasesPage.js';
import {
  blankPurchaseLine,
  blankStock,
  boardReference,
  previousSingleProductOrder,
  purchaseSeedFromOrder,
  withoutEditorFields,
} from '../web/purchase-seed.js';
import { purchaseActions } from '../web/record-action-lists.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { applyCorrection, previewCorrection, saveDoc } from '../../../tests/support/receive-fixture.js';

const line = (id: number, productId: number, remainingQuantity: number) => ({
  id,
  productId,
  productName: '虚构箱' + productId,
  quantity: remainingQuantity,
  remainingQuantity,
  unit: '只',
});

test('采购单页“安排订料”读到的订单编号和 pageParams 一致：012 当作没给，改开新建采购单', () => {
  const hash = '#purchases?create=1&order=012';
  assert.equal(pageParams('purchases', hash).order, undefined);
  assert.deepEqual(routePurchaseEditor(hash), { type: 'purchase', seed: { supplierId: undefined, stockIds: [] } });
  assert.deepEqual(routePurchaseEditor('#purchases?create=1&order=12&products=3,5'), {
    type: 'purchase-launch',
    value: { orderId: 12, productIds: [3, 5] },
  });
  assert.deepEqual(routePurchaseEditor('#purchases?create=1&supplier=4&stocks=7,8&n=1700000000000'), {
    type: 'purchase',
    seed: { supplierId: 4, stockIds: [7, 8] },
  });
  assert.equal(routePurchaseEditor('#purchases?order=12'), null, '不带 create=1 不打开编辑窗');
});

test('采购单详情渲染：更正到货后标“已更正”不说“冲销”，显示待到与更正后的数量', () => {
  const base = businessBase(actor),
    { store, ops, flow } = base;
  try {
    const supplier = base.supplier({ name: '虚构履约供应商' });
    const item = base.raw({ name: '虚构纸板1', specification: '规格1', length: 100, width: 80, dimensionUnit: 'cm', material: 'K=A', flute: 'BC' });
    const purchase = ops.savePurchase(
      {
        supplierId: supplier.id,
        status: '已订货',
        orderDate: '2026-10-01',
        lines: [{ ...item, stockItemId: item.id, quantity: '10000', unitPrice: '2.1234', priceBasis: 'quantity' }],
      },
      actor,
    );
    const arrival = saveDoc(
      flow,
      'arrival',
      {
        date: '2026-10-20',
        supplierId: supplier.id,
        reference: randomUUID(),
        lines: [{ stockId: item.id, purchaseLineId: purchase.lines[0].id, item, quantity: '10000', unitPrice: '2.1234', priceBasis: 'quantity' }],
      },
      actor,
    );
    base.check(arrival);
    const readPurchase = () =>
      new OperationsService(store).views.purchases(true).find((p) => p.id === purchase.id) ?? assert.fail('采购单读不到');
    const receipt = readPurchase().receipts.find((r) => r.effective);
    assert.ok(receipt);
    const input = {
      expectedVersion: receipt.version,
      reason: '虚构验收：原登记数量录错',
      items: [{ index: 0, lineId: receipt.correctionLines[0].lineId, quantity: '5000' }],
    };
    const preview = previewCorrection(store, receipt.id, input, actor);
    applyCorrection(store, receipt.id, { ...input, requestId: randomUUID(), previewDigest: preview.previewDigest }, actor);
    const p = readPurchase();
    const html = renderToStaticMarkup(
      createElement(
        SlotProvider,
        { value: { ReceiptHistory: (props) => createElement(flowPages.ReceiptHistory, props) } satisfies Slots },
        createElement(PurchaseDetails, { row: p }),
      ),
    );
    assert.match(html, /待到/);
    assert.match(html, /5000/);
    assert.match(html, /已更正/);
    assert.doesNotMatch(html, /已冲销/);
    assert.match(html, /已入库/);
    assert.match(html, /更正后的数量/, '到货记录和到货单本身同一套叫法：已入库，标明是更正后的数量');
  } finally {
    store.close();
  }
});

test('预填采购单：只带产品的材质和楞型，尺寸、张数、单价留空', () => {
  const o = { id: 9, lines: [line(1, 1, 10), line(2, 2, 5)] };
  const products = [
    { id: 1, name: '虚构外箱', material: 'K=A', flute: 'BC' },
    { id: 2, name: '虚构内盒', material: '', flute: 'E' },
  ];
  const seed = purchaseSeedFromOrder(o, products, [1, 2]);
  assert.equal(seed.customerOrderId, 9);
  assert.equal(seed.lines.length, 2);
  assert.equal(seed.lines[0].name, '虚构外箱 纸板');
  assert.equal(seed.lines[0].material, 'K=A');
  assert.equal(seed.lines[0].flute, 'BC');
  for (const l of seed.lines) {
    assert.equal(l.quantity, '');
    assert.equal(l.unitPrice, null);
    assert.equal(l.length, null);
    assert.equal(l.width, null);
    assert.equal(l.dimensionUnit, null);
    assert.equal(l.stockItemId, null);
    assert.equal(l.unit, '张');
    assert.equal('reference' in l, false);
  }
  assert.equal(seed.lines[1].material, '');
  assert.equal(purchaseSeedFromOrder(o, products, []).lines.length, 2);
});

test('新建的空白：库存品和纸板名称留空让人填，新的一行纸板计价方式先是按张；订单明细没产品名的预填行名称也空', () => {
  assert.equal(blankStock('raw').name, '');
  assert.equal(blankStock('finished').name, '');
  assert.equal(blankPurchaseLine().name, '');
  assert.equal(blankPurchaseLine().priceBasis, 'quantity');
  const o = { id: 9, lines: [{ productId: 3 }] };
  const [nameless] = purchaseSeedFromOrder(o, [], [3]).lines;
  assert.equal(nameless.name, '');
  assert.equal(nameless.priceBasis, 'quantity');
});

test('参考上次：只认同一产品的单产品订单、有效且只有一行、尺寸齐全的采购', () => {
  const current = { id: 9, lines: [line(1, 1, 10)] };
  const orders = [
    current,
    { id: 3, orderDate: '2026-09-01', status: '已发货', materialProgress: 'done', lines: [line(1, 1, 10)] },
    { id: 5, orderDate: '2026-10-01', status: '已发货', materialProgress: 'done', lines: [line(1, 1, 10)] },
    { id: 7, orderDate: '2026-10-20', status: '已发货', materialProgress: 'done', lines: [line(1, 1, 5), line(2, 2, 5)] },
    { id: 8, orderDate: '2026-10-25', status: '已发货', materialProgress: 'none', lines: [line(1, 1, 5)] },
    { id: 6, orderDate: '2026-10-30', status: '已取消', materialProgress: 'done', lines: [line(1, 1, 5)] },
  ];
  assert.equal(previousSingleProductOrder(orders, current, 1)?.id, 5);
  assert.equal(previousSingleProductOrder(orders, current, 2), undefined);

  const spec = { length: 1250, width: 1000, dimensionUnit: 'mm', material: 'K=A', flute: 'BC' };
  assert.deepEqual(
    boardReference([
      { id: 1, number: 'CG-虚构旧', orderDate: '2026-09-01', businessStatus: '全部到货', lines: [{ ...spec, length: 900 }] },
      { id: 2, number: 'CG-虚构新', orderDate: '2026-10-01', businessStatus: '已订货', lines: [spec] },
      { id: 3, number: 'CG-虚构取消', orderDate: '2026-10-02', businessStatus: '已取消', lines: [spec] },
    ]),
    { number: 'CG-虚构新', ...spec },
  );
  assert.equal(boardReference([{ id: 4, number: 'CG-虚构两行', businessStatus: '已订货', lines: [spec, spec] }]), null);
  assert.equal(
    boardReference([{ id: 5, number: 'CG-虚构无单位', businessStatus: '已订货', lines: [{ ...spec, dimensionUnit: null }] }]),
    null,
  );
  assert.equal(boardReference(undefined), null);

  const seed = purchaseSeedFromOrder(current, [{ id: 1, name: '虚构外箱', material: '', flute: '' }], [1], {
    1: { number: 'CG-虚构新', ...spec },
  });
  const l = seed.lines[0];
  assert.equal(l.reference, '参考上次 CG-虚构新');
  assert.equal(l.length, 1250);
  assert.equal(l.width, 1000);
  assert.equal(l.dimensionUnit, 'mm');
  assert.equal(l.material, 'K=A', '产品没写材质时用上次的');
  assert.equal(l.quantity, '', '张数仍然留空');
  assert.equal(l.unitPrice, null, '不带上次的单价');
  assert.equal('reference' in withoutEditorFields(seed.lines)[0], false);
});

type PurchaseCase = { status: string; arrival: string; received: boolean; localAdmin: boolean };
function purchaseLabels(c: PurchaseCase) {
  const idle = () => undefined;
  const lists = purchaseActions({
    row: { id: 2, number: 'PO-1', businessStatus: c.status, arrivalProgress: c.arrival, receipts: c.received ? [{}] : [] },
    plan: null,
    working: false,
    localAdmin: c.localAdmin,
    saveStatus: idle,
    ask: idle,
    setDialog: idle,
    onEdit: idle,
    edit: { label: '编辑', onClick: idle },
  });
  return [...lists.steps, ...lists.extra, ...lists.danger].map((a) => a.label + (a.disabled ? '（不能点）' : ''));
}

test('采购单详情：待订货能导出或直接改待到货，已订货没到过货才能退回，已取消才能恢复', () => {
  const none = { arrival: '未到货', received: false, localAdmin: false };
  assert.deepEqual(purchaseLabels({ status: '待订货', ...none }), ['导出订货单', '不导出，直接改成待到货', '取消采购单']);
  assert.deepEqual(purchaseLabels({ status: '已订货', ...none }), ['登记到货', '重新导出订货单', '到货记录', '退回待订货', '取消采购单']);
  assert.deepEqual(purchaseLabels({ status: '已取消', ...none }), ['恢复为待订货']);
  for (const status of purchaseBusinessStatuses) assert.ok(purchaseLabels({ status, ...none }).length > 0, status);
});

test('采购单详情：到过货的不能退回；全部到货只有本机管理员能取消；到过货的取消单只有本机管理员能恢复', () => {
  const partial = { arrival: '部分到货', received: true };
  assert.deepEqual(purchaseLabels({ status: '已订货', ...partial, localAdmin: false }), ['登记到货', '重新导出订货单', '到货记录', '取消采购单']);
  const full = { arrival: '全部到货', received: true };
  assert.deepEqual(purchaseLabels({ status: '已订货', ...full, localAdmin: false }), ['重新导出订货单', '到货记录']);
  assert.deepEqual(purchaseLabels({ status: '已订货', ...full, localAdmin: true }), ['重新导出订货单', '到货记录', '取消采购单']);
  assert.deepEqual(purchaseLabels({ status: '已取消', ...partial, localAdmin: false }), ['恢复为待订货（不能点）']);
  assert.deepEqual(purchaseLabels({ status: '已取消', ...partial, localAdmin: true }), ['恢复为待订货']);
});
