// 财务给装配填进插槽 finance 的（接口定义在 modules/core/web/slots.tsx）
import { finRead } from './fin-api';
import type { FinanceForApp } from './sockets/finance-for-app';

export const financeForApp: FinanceForApp = {
  finance: {
    async dueSoon(days, limit) {
      const page = await finRead('GET /finance/due-soon', { query: { days, pageSize: limit } });
      return page.rows;
    },
  },
};
