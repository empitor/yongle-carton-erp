/**
 * 存货期初和总账对不对得上（只提示、不拦）：总账一边是启用时填的期初（fin_opening，按记账模板 inventory 的原材料、
 * 库存商品科目，连同下级科目），成本一边是启用月那次成本计算里人填的存货期初（执行明细按库存品种类加）。
 * 启用月成本算完才比；没算之前是“等算成本”，不算差额。结账检查（只在启用月）、财务设置-基本页、计算成本窗口都读它。
 * startClosed：启用月已经结账。之后人用调整凭证改总账，这里仍按启用时的期初比，设置页据此只列数、不再标黄。
 */
import { z } from 'zod';
import type { Actor, Store } from '../../../core/server/index.js';
import { exists, one } from '../../../core/server/index.js';
import { financeFacts } from '../../../finance-facts/server/index.js';
import { financeActor } from '../base/core.js';
import { readFinanceSettings } from '../base/settings.js';
import { financeTemplate } from '../base/template.js';
import { costingJob } from './costing-origins.js';
import { readCostingDetails } from './costing-details.js';

const stockKinds = financeFacts.stock.kinds();
/** 比哪几种存货：库存品种类和记账模板 inventory 里对应的键 */
const compared = [
  { kind: stockKinds.raw, field: 'raw' },
  { kind: stockKinds.finished, field: 'finished' },
] as const;

/** 一个存货科目：种类、科目、科目名、总账期初、成本期初（启用月还没算成本是 null）、差额（总账减成本，没算是 null），金额是分 */
type StockOpeningRow = {
  kind: string;
  account: string;
  name: string;
  ledger: number;
  costing: number | null;
  difference: number | null;
};
export type StockOpeningCheck = { state: 'not_enabled' | 'waiting_costing' | 'checked'; rows: StockOpeningRow[]; startClosed: boolean };

const ledgerRow = z.object({ name: z.string(), cents: z.number().int() });

/** 总账期初：这个科目连同下级科目、不带辅助明细的行（辅助明细已加进合计行）借减贷 */
function ledgerOpening(db: Store['db'], account: string) {
  const found = one(
    db,
    ledgerRow,
    `SELECT a.name,(SELECT coalesce(sum(debit-credit),0) FROM fin_opening
        WHERE auxiliary_id IS NULL AND account_code LIKE a.code||'%') AS cents
      FROM fin_accounts a WHERE a.code=?`,
    account,
  );
  return found ?? { name: account, cents: 0 };
}

/** 存货期初和总账对一下：没启用不比；启用月成本没算是等算成本；算了逐科目列出两边和差额 */
export function stockOpeningCheck(store: Store): StockOpeningCheck {
  const start = readFinanceSettings(store.db).start_period;
  if (!start) return { state: 'not_enabled', rows: [], startClosed: false };
  const mapping = financeTemplate(store, 'inventory');
  const job = costingJob(store.db, start);
  const items = job ? readCostingDetails(job).rows : null;
  const rows = compared.map(({ kind, field }) => {
    const account = mapping(field),
      { name, cents: ledger } = ledgerOpening(store.db, account);
    const costing = items && items.filter((r) => r.kind === kind).reduce((n, r) => n + r.openingCents, 0);
    return { kind, account, name, ledger, costing, difference: costing === null ? null : ledger - costing };
  });
  const startClosed = exists(store.db, "SELECT 1 FROM fin_periods WHERE period=? AND status='closed'", start);
  return { state: items ? 'checked' : 'waiting_costing', rows, startClosed };
}

/** 财务设置页、计算成本窗口读的（要财务查看权限） */
export function readStockOpeningCheck(actor: Actor | null, store: Store) {
  financeActor(actor);
  return stockOpeningCheck(store);
}

/** 结账清单那一步过没过：还在等算成本，或每个科目都没有差额 */
export const stockOpeningOk = (check: StockOpeningCheck) => check.rows.every((r) => !r.difference);
