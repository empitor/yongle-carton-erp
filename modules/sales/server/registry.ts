import { rows } from '../schema/rows.js';
import type { DatabaseSync } from 'node:sqlite';
import { AppError, many } from '../../core/server/index.js';
import type { FlowSalesHooks, OperationsSalesHooks, SalesRegistry } from './sockets/sales-registry.js';

let flowHooks: FlowSalesHooks | undefined;
let operationsHooks: OperationsSalesHooks | undefined;

/** 留给单据流转、采购库存的登记口子（插座 sockets/sales-registry.ts） */
export const salesRegistry: SalesRegistry = {
  /** 含已归档客户的厂区，按厂区编号批量查所属客户。 */
  siteOwners(db: DatabaseSync, ids: readonly number[]) {
    if (!ids.length) return new Map<number, number | null>();
    const owner = rows.customer_sites.pick({ id: true, customer_id: true })
      .extend({ customer_id: rows.customer_sites.shape.customer_id.nullable() });
    const sites = many(
      db, owner,
      `SELECT id,CASE WHEN customer_id BETWEEN 1 AND ? THEN customer_id END AS customer_id
       FROM customer_sites WHERE id IN (SELECT value FROM json_each(?))`,
      Number.MAX_SAFE_INTEGER, JSON.stringify(ids),
    );
    return new Map(sites.map((site) => [site.id, site.customer_id]));
  },
  registerFlow(hooks: FlowSalesHooks): void {
    if (flowHooks) throw new AppError('单据流转模块已登记销售钩子。', 500);
    flowHooks = hooks;
  },
  registerOperations(hooks: OperationsSalesHooks): void {
    if (operationsHooks) throw new AppError('采购库存模块已登记销售钩子。', 500);
    operationsHooks = hooks;
  },
};

export function requireFlowHooks(): FlowSalesHooks {
  if (!flowHooks) throw new AppError('缺少单据流转模块的销售钩子登记。', 500);
  return flowHooks;
}

export function requireOperationsHooks(): OperationsSalesHooks {
  if (!operationsHooks) throw new AppError('缺少采购库存模块的销售钩子登记。', 500);
  return operationsHooks;
}
