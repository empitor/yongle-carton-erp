import type { FinanceApi } from '../../shared/index';

/** 装配填进插槽 finance 的：今日页的近期到期应收应付 */
export type FinanceWebForApp = {
  finance: {
    /** days 天内到期的，最多 limit 条；没有财务权限时服务端拒绝，调用方当作没有 */
    dueSoon(days: number, limit: number): Promise<FinanceApi['GET /finance/due-soon']['response']['rows']>;
  };
};
