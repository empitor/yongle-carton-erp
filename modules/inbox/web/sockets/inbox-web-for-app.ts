import type { InboxApi } from '../../shared/index';
import type { UiComponent } from '../../../core/web/index';

/** 装配用的：设置里的“消息接入”页签，和插槽 inbox（今日页、导航角标、订单详情的“来源”） */
export type InboxWebForApp = {
  ChannelSettings: UiComponent<object>;
  inbox: {
    /** 待处理的收件：最前面 limit 条和一共几条 */
    pending(limit: number): Promise<{ rows: InboxApi['GET /inbox']['response']['rows']; total: number }>;
    /** 这张订单的来源收件：一句说明（来源、发送人、文件或文字消息、收到时间）和打开那条收件的地址 */
    orderSources(orderId: number): Promise<{ id: number; text: string; href: string }[]>;
  };
};
