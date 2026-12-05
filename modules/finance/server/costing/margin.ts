import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import { periodSchema } from '../../shared/index.js';
import { count, many, type Actor, type Store } from '../../../core/server/index.js';
import { financeFacts } from '../../../finance-facts/server/index.js';
import { financeActor } from '../base/core.js';
import { pageQuery } from '../base/query.js';
import { proportion } from '../base/amounts.js';
import { sourceBooked } from '../events/event-source-obligations.js';
import { endOfMonth } from '../base/periods.js';
import { costingJob, lateMovements } from './costing-origins.js';
import { markOf, readCostingDetails } from './costing-details.js';

/** 毛利：按订单、客户、产品或月份看送货收入减销售成本；这个月还没算成本时按上个有成本的月份估算。 */
/**
 * 毛利的收入按记账月份归月：送货收入凭证的日期（补录到已结账月份的单据记在最早没结账的月份），和总账逐月对得上。
 * 没有收入凭证的（开票确认收入、还没生成凭证的）用单据日期，出库流水按跨期补登计入以后月份的跟着成本走：
 * 参数依次是计入这个月的送货单（JSON）、这个月、移出这个月的送货单（JSON）。
 * 成本（fin_cost_sales）按成本计算的月份，补录单据的出库流水按跨期补登计入那个月，两边落在同一个月。
 */
const bookedMonth = `coalesce(
  (SELECT substr(bv.date,1,7) FROM fin_vouchers bv WHERE bv.id=e.voucher_id AND bv.status<>'void'),
  CASE WHEN e.source_id IN (SELECT value FROM json_each(?)) THEN ?
    WHEN e.source_id IN (SELECT value FROM json_each(?)) THEN NULL ELSE substr(e.date,1,7) END)`;

/** 财务这边还算有效（观察记录是已确认）的送货单 */
const confirmedDelivery = z.object({ source_id: rows.fin_source_observations.shape.source_id });

/**
 * 出库流水按跨期补登挪了月份的送货单：单据日期在 period 以前、计入 period 成本的（movedIn），
 * 和单据日期在 period、period 算完成本以后才登记、计入以后月份的（movedOut），都是送货单编号的 JSON；
 * lateOutflows 是 movedIn 里还有效的送货单的出库，按 deliveryOutflows 的样子给估算成本用
 */
function lateDeliveries(db: Store['db'], period: string) {
  const job = costingJob(db, period);
  const asOf = job ? markOf(readCostingDetails(job)) : undefined;
  const range = { from: period + '-01', to: endOfMonth(period) };
  const delivered = (list: ReturnType<typeof lateMovements>) => list.filter((m) => m.origin === 'delivery');
  const lateIn = delivered(lateMovements(db, period, [], asOf));
  const lateOut = asOf ? delivered(financeFacts.stock.movements(db, { dates: range, after: asOf })) : [];
  const sources = (list: typeof lateIn) => JSON.stringify([...new Set(list.map((m) => m.sourceId))]);
  const movedIn = sources(lateIn);
  const confirmed = new Set(
    many(
      db,
      confirmedDelivery,
      `SELECT source_id FROM fin_source_observations
        WHERE source_kind='delivery' AND status='confirmed' AND source_id IN (SELECT value FROM json_each(?))`,
      movedIn,
    ).map((r) => r.source_id),
  );
  const lateOutflows: Outflow[] = lateIn
    .filter((m) => m.sourceId !== null && confirmed.has(m.sourceId))
    .map((m) => ({
      orderId: m.orderId, customerId: m.customerId, productId: m.productId,
      itemId: m.stockId, unit: m.unit, quantity: -m.quantity,
    }));
  return { movedIn, movedOut: sources(lateOut), lateOutflows };
}

/** 分组的值：订单、客户、产品编号，或月份（YYYY-MM）；流水没挂订单、产品的是空 */
const marginGroup = z.union([z.number(), z.string()]).nullable();
type MarginGroup = z.output<typeof marginGroup>;
/** 毛利按什么分组：订单、客户、产品、月份 */
const groupBys = ['order', 'customer', 'product', 'month'] as const;
type GroupBy = (typeof groupBys)[number];

/** 上个有成本的月份的期初加入库数量和金额（库存品、单位） */
const priorCost = z.object({
  stock_id: rows.fin_inventory_costs.shape.stock_id,
  unit: rows.fin_inventory_costs.shape.unit,
  cost_quantity: z.number(),
  cost_amount: z.number(),
});
/**
 * 毛利还没算成本时的估算口径：这个月成品送货出库的数量（窗口给），加上按跨期补登计入这个月的送货出库（late，
 * 收入也算在这个月），按分组和库存品合计，只要 selected 里的分组，
 * 各库存品按 period 以前最后一个有成本的月份的期初加入库数量、金额（没有的是空）。
 */
function marginFacts(db: Store['db'], group: GroupBy, period: string, selected: MarginGroup[], late: Outflow[]) {
  const wanted = new Set(selected);
  const keyOf = {
    order: (r: Outflow) => r.orderId,
    customer: (r: Outflow) => r.customerId,
    product: (r: Outflow) => r.productId,
    month: () => period,
  }[group];
  const facts = new Map<string, { group_id: MarginGroup; item_id: number; unit: string; quantity: number }>();
  for (const r of [...financeFacts.stock.deliveryOutflows(db, period), ...late]) {
    const group_id = keyOf(r);
    if (!wanted.has(group_id)) continue;
    const key = JSON.stringify([group_id, r.itemId]);
    const fact = facts.get(key) ?? { group_id, item_id: r.itemId, unit: r.unit, quantity: 0 };
    fact.quantity += r.quantity;
    facts.set(key, fact);
  }
  const pairs = new Map([...facts.values()].map((f) => [JSON.stringify([f.item_id, f.unit]), [f.item_id, f.unit]]));
  const costs = new Map(
    many(
      db,
      priorCost,
      `SELECT c.stock_id,c.unit,c.opening_qty+c.in_qty AS cost_quantity,c.opening_cents+c.in_cents AS cost_amount
        FROM json_each(?) j JOIN fin_inventory_costs c ON c.stock_id=json_extract(j.value,'$[0]') AND c.unit=json_extract(j.value,'$[1]')
        AND c.period=(SELECT max(prior.period) FROM fin_inventory_costs prior WHERE prior.stock_id=c.stock_id AND prior.unit=c.unit AND prior.period<?)`,
      JSON.stringify([...pairs.values()]),
      period,
    ).map((c) => [JSON.stringify([c.stock_id, c.unit]), c]),
  );
  return [...facts.values()].map((f) => ({ ...f, cost: costs.get(JSON.stringify([f.item_id, f.unit])) }));
}
type Outflow = ReturnType<typeof financeFacts.stock.deliveryOutflows>[number];

/** 毛利一行：分组（订单、客户、产品编号或月份）、收入、成本（还没算的是空）、毛利，和是不是按估算 */
const marginRow = z.object({
  group_id: marginGroup,
  revenue: z.number(),
  cost: z.number().nullable(),
  margin: z.number().nullable(),
  estimated: z.number(),
});

export class FinanceMargin {
  constructor(private readonly store: Store) {}
  private get db() {
    return this.store.db;
  }

  get(actor: Actor | null, raw: unknown) {
    financeActor(actor);
    const q = z
      .object({
        period: periodSchema,
        group: z.enum(groupBys).default('order'),
      })
      .parse(raw);
    const listSql = `WITH revenue AS (
      SELECT line.order_id,
        CASE WHEN e.party_kind='customer' THEN cast(e.party_id AS INTEGER) END AS customer_id,
        line.product_id,? AS period,coalesce(line.net_cents,0) AS amount
      FROM fin_source_observations x JOIN fin_events e ON e.id=x.event_id JOIN fin_event_lines line ON line.event_id=e.id
      -- 单据有效的按单据算；单据删了、原凭证还留着的（核对后保留凭证）按入账算，和总账收入对得上
      WHERE e.source_kind='delivery' AND e.status<>'before_opening'
      AND (x.status='confirmed' OR (x.status='deleted' AND ${sourceBooked('e')}))
      AND ${bookedMonth}=?
    ), ungrouped AS (
      SELECT order_id,customer_id,product_id,period,amount AS revenue,NULL AS cost FROM revenue
      UNION ALL SELECT order_id,customer_id,product_id,period,0,cost_cents FROM fin_cost_sales WHERE period=?
    ), facts AS (
      SELECT CASE ? WHEN 'order' THEN order_id WHEN 'customer' THEN customer_id
        WHEN 'product' THEN product_id WHEN 'month' THEN period END AS group_id,revenue,cost FROM ungrouped
    )
    SELECT group_id,sum(revenue) AS revenue,sum(cost) AS cost,sum(revenue)-sum(cost) AS margin,
      (sum(cost) IS NULL OR NOT EXISTS(SELECT 1 FROM fin_period_jobs WHERE period=? AND kind='costing')) AS estimated
      FROM facts GROUP BY group_id`;
    const { movedIn, movedOut, lateOutflows } = lateDeliveries(this.db, q.period);
    const listValues = [q.period, movedIn, q.period, movedOut, q.period, q.period, q.group, q.period];
    const data = pageQuery(raw, {
      count: () => count(this.db, 'SELECT count(*) FROM (' + listSql + ')', ...listValues),
      read: (oldest, limit, offset) => many(
        this.db, marginRow,
        'SELECT * FROM (' + listSql + ') ' +
          (oldest ? 'ORDER BY group_id ASC' : 'ORDER BY group_id DESC') + ' LIMIT ? OFFSET ?',
        ...listValues, limit, offset,
      ),
    });
    const selected = data.rows.filter((r) => r.estimated && r.cost == null).map((r) => r.group_id);
    if (!selected.length) return data;
    const facts = marginFacts(this.db, q.group, q.period, selected, lateOutflows);
    const estimates = new Map<unknown, { cost: number; missing: number }>();
    for (const f of facts) {
      const value = estimates.get(f.group_id) ?? { cost: 0, missing: 0 };
      if (!f.cost?.cost_quantity) value.missing++;
      else value.cost += proportion(f.cost.cost_amount, f.quantity, f.cost.cost_quantity);
      estimates.set(f.group_id, value);
    }
    return {
      ...data,
      rows: data.rows.map((row) => {
        const value = estimates.get(row.group_id);
        if (!row.estimated || row.cost != null || !value) return row;
        return {
          ...row,
          cost: value.missing ? null : value.cost,
          margin: value.missing ? null : Number(row.revenue) - value.cost,
          missingCostStocks: value.missing,
        };
      }),
    };
  }
}
