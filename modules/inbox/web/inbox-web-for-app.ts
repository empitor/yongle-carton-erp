// 收件箱给装配的：设置里的“消息接入”页签，和插槽 inbox（接口定义在 modules/core/web/slots.tsx）
import { pageHref } from '../../core/shared/index';
import { beijingTime } from '../../core/web/index';
import { inboxChannelLabels } from '../shared/index';
import ChannelSettings from './ChannelSettings';
import { readInbox, readOrderSources } from './inbox-api';
import type { InboxWebForApp } from './sockets/inbox-web-for-app';

export const inboxWebForApp: InboxWebForApp = {
  ChannelSettings,
  inbox: {
    async pending(limit) {
      const v = await readInbox({ status: 'pending', channel: '', q: '', page: 1 }, limit);
      return { rows: v.rows, total: v.filteredRecords };
    },
    async orderSources(orderId) {
      const rows = await readOrderSources(orderId);
      return rows.map((item) => ({
        id: item.id,
        text: [inboxChannelLabels[item.channel], item.senderName, item.fileName || '文字消息', beijingTime(item.receivedAt)]
          .filter(Boolean)
          .join(' · '),
        href: pageHref('inbox', { item: item.id }),
      }));
    },
  },
};
