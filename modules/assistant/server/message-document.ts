// 消息的 document 列（assistant_messages.document）的结构：conversation.ts 的 message 写（参数类型是 z.input），
// 读出来给页面看（thread-view.ts）。给页面看的那些字段（shownFields）和卡片结构在 shared/assistant-views.ts。
import { z } from 'zod';
import { planCardSchema, shownFields } from '../shared/assistant-views.js';

/**
 * hidden 的不显示；turn 是这一轮的原样记录，chat/session-history.ts 写、只给模型回放，结构在那里，这里不校验、不给页面。
 */
export const storedMessageSchema = z.object({
  ...shownFields,
  plans: z.array(planCardSchema).optional(),
  /** 卡片确认、拒绝后的“接着办”：不显示 */
  hidden: z.literal(true).optional(),
  turn: z.unknown().optional(),
});
