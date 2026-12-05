// 经营概况的送货金额、到货金额和财务月度台账的理论收入、理论支出同一个口径、同一处算（虚构数据、内存库）
import { sales, trackOrders } from '../../modules/sales/server/index.js';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { z } from 'zod';
import { buildDashboard } from '../../modules/overview/server/index.js';
import { financeForAssistant } from '../../modules/finance/server/index.js';
import { flowActions } from '../../modules/flow/server/index.js';
import { quantityUnits } from '../../modules/core/shared/index.js';
import { maker, physical, deliveryDoc } from '../finance/finance-fixture.js';
import { flowFinance } from '../finance/finance-flow-fixture.js';
import { shipOnDocDate } from '../support/ship-date.js';
import { clerk } from '../support/flow-fixture.js';
import { readAs } from '../support/read-result.js';

const readFinanceTool = financeForAssistant.readTool;

const yuanToCents = (yuan: string) => Math.round(Number(yuan) * 100);
function monthlyCents(store: Parameters<typeof readFinanceTool>[0], period: string) {
  const row = readAs(readFinanceTool(store, maker, 'finance.monthly', { period }, { record: () => {} }), {
    theoreticalIncome: z.string(),
    theoreticalExpense: z.string(),
    ordered: z.string(),
  });
  return {
    theoreticalIncome: yuanToCents(row.theoreticalIncome),
    theoreticalExpense: yuanToCents(row.theoreticalExpense),
    ordered: yuanToCents(row.ordered),
  };
}

test('同一批单据（部分送货、上个月的送货、撤销的送货、更正过的到货、退货）：经营概况的送货金额、到货金额等于财务同月的理论收入、理论支出', async () => {
  const t = await flowFinance();
  try {
    const { f } = t;
    // 送货：订单 100 只送了两回（部分送货），再送一张后撤销；9 月还有一张（不在 10 月里）
    t.deliver('30');
    t.deliver('25');
    t.reverse(t.deliver('5').id);
    const old = f.order(10, { orderDate: '2026-09-01', taxRate: 0, taxMode: '未税' });
    const september = f.draft('delivery', {
      date: '2026-09-28',
      customerId: f.customer.id,
      lines: [{ orderId: old.id, orderLineId: old.lines[0].id, stockId: f.finished.id, quantity: '7' }],
    });
    f.confirmId(september.id, shipOnDocDate(f.flow, september.id));
    // 到货：一张更正过数量（原单被替代），一张退了 3 张（退货不改到货单的金额）
    const corrected = t.receive('6000', '虚构供应商单号-甲');
    t.correctArrival(corrected.id, '5000');
    const returned = t.receive('2000', '虚构供应商单号-乙');
    new flowActions.PurchaseReturns(f.store).create(maker, {
      arrivalId: returned.id,
      date: '2026-10-28',
      reason: '虚构质量问题',
      requestId: randomUUID(),
      lines: [{ lineIndex: 0, quantity: '3' }],
    });
    // 一张没写数量单位的送货单：算不出金额，两边都不计入合计，经营概况另计一张
    physical(f.store, 900, 'delivery', '2026-10-20', deliveryDoc('3', { line: { unit: '' } }));
    t.sync();
    const month = monthlyCents(f.store, '2026-10');
    const dashboard = buildDashboard(f.store, [], { start: '2026-10-01', end: '2026-10-31' }, '2026-10-31', { workbench: false });
    assert.deepEqual(
      [dashboard.deliveredCents, dashboard.overview.purchases.arrivedCents],
      [month.theoreticalIncome, month.theoreticalExpense],
    );
    assert.deepEqual([month.theoreticalIncome, month.theoreticalExpense], [5500, 700000], '55 只 × 1 元；7000 张 × 1 元');
    assert.deepEqual([dashboard.deliveryUncomputed, dashboard.overview.purchases.arrivalUncomputed], [1, 0], '缺数量单位的那张计入算不出金额的张数');
  } finally {
    t.f.store.close();
  }
});

test('到货明细没写计价方式：照常核对入库，计价方式留空、不按平方米算钱；经营概况和财务都按缺价格等人补', async () => {
  const t = await flowFinance();
  try {
    const { f } = t;
    const size = { length: 1000, width: 800, dimensionUnit: 'mm' };
    const board = f.ops.saveItem({ name: '虚构定尺纸板', kind: 'raw', unit: '张', ...size }, clerk);
    const arrival = f.confirm('arrival', {
      supplierId: f.supplier.id,
      reference: '虚构送货单-没写计价方式',
      lines: [
        { stockId: board.id, item: { name: board.name, unit: '张', ...size }, quantity: '10', unitPrice: '2', differenceReason: '虚构无采购单' },
      ],
    });
    assert.equal(arrival.status, 'confirmed', '缺计价方式不拦到货');
    assert.deepEqual([arrival.lines[0].priceBasis, arrival.lines[0].amount], [null, null], '没写就是没写，不默认按平方米');
    assert.equal(f.ops.items(true, board.id)[0].balanceUnits, quantityUnits('10'), '照常入库');
    const dashboard = buildDashboard(f.store, [], { start: '2026-10-01', end: '2026-10-31' }, '2026-10-31', { workbench: false });
    assert.deepEqual([dashboard.overview.purchases.arrivedCents, dashboard.overview.purchases.arrivalUncomputed], [0, 1]);
    t.sync();
    const e = t.current(arrival.id);
    const missing = readAs(JSON.parse(e.snapshot), { missing: z.array(z.string()) }).missing;
    assert.deepEqual([e.status, missing], ['info_pending', ['price']], '财务按缺价格等人补');
  } finally {
    t.f.store.close();
  }
});

test('本月接单：财务月度台账和经营概况同一个口径，待确认、已取消的订单都不算', async () => {
  const t = await flowFinance();
  try {
    const { f } = t;
    f.order(30, { orderDate: '2026-10-05', status: '待确认' });
    f.order(40, { orderDate: '2026-10-06', status: '已取消' });
    const month = monthlyCents(f.store, '2026-10');
    const october = trackOrders(f.store, sales(f.store).orders()).filter((o) => o.orderDate.startsWith('2026-10'));
    const dashboard = buildDashboard(f.store, october, { start: '2026-10-01', end: '2026-10-31' }, '2026-10-31', { workbench: false });
    assert.equal(month.ordered, dashboard.amountCents);
    assert.equal(month.ordered, 10000, '只算已确认的那张：100 只 × 1 元');
  } finally {
    t.f.store.close();
  }
});
