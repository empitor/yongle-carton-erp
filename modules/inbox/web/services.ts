// 收件箱给别的模块用的服务接口（由 src/slots.ts 装进插槽，接口定义在 modules/core/web/slots.tsx）
import { readInbox } from './inbox-api';

/** 收件箱：今日页列待处理的 */
export const inboxService = {
  async pending(limit: number) {
    const v = await readInbox({ status: 'pending', channel: '', q: '', page: 1 }, limit);
    return { rows: v.rows, total: v.filteredRecords };
  },
};
