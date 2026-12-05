import type { Store } from '../../../core/server/index.js';
import { FinanceLedger } from './ledger.js';

/**
 * 要记凭证的财务服务类共用的开头：store、库，用到时才建的凭证服务（FinanceLedger）。
 * 放在凭证层而不是 base/：地基不反过来引凭证层（base/jobs.ts 的 JobLedger）。
 */
export class FinanceService {
  private vouchers?: FinanceLedger;
  constructor(protected readonly store: Store) {}
  protected get db() {
    return this.store.db;
  }
  protected get ledger() {
    this.vouchers ??= new FinanceLedger(this.store);
    return this.vouchers;
  }
}
