// 收件箱给别的模块用的服务接口（由 src/slots.ts 装进插槽，接口定义在 modules/core/web/slots.tsx）
import { pageHref } from '../../core/shared/index';
import { beijingTime } from '../../core/web/index';
import { inboxChannelLabels } from '../shared/index';
import { readInbox, readOrderSources } from './inbox-api';

/** 收件箱：今日页列待处理的；订单详情的“来源”列这张订单是从哪几条收件建的 */
export const inboxService = {
  async pending(limit: number) {
    const v = await readInbox({ status: 'pending', channel: '', q: '', page: 1 }, limit);
    return { rows: v.rows, total: v.filteredRecords };
  },
  /** 这张订单的来源收件（直接新建的、转订单后导入的）：一句说明（来源、发送人、文件或文字消息、收到时间）和打开那条收件的地址 */
  async orderSources(orderId: number) {
    const rows = await readOrderSources(orderId);
    return rows.map((item) => ({
      id: item.id,
      text: [inboxChannelLabels[item.channel], item.senderName, item.fileName || '文字消息', beijingTime(item.receivedAt)]
        .filter(Boolean)
        .join(' · '),
      href: pageHref('inbox', { item: item.id }),
    }));
  },
};
