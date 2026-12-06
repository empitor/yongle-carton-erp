// 只管：流程类工具存在会话里的一格状态（基础 toolKit 的 conversation.slot）。存在 assistant_threads.document 的同名一项，
// 读按给的结构核对，写整格换掉、改会话的更新时间。工具能用的格子登记在 TOOL_SLOTS（识别导入的识别任务 orderWorkflow）；
// 对话层自己的（搜过的网址 webUrls）不给。清空会话时一起清掉（conversation.ts 的 clear）。
import { z } from 'zod';
import { AppError, one, parseStoredJson } from '../../core/server/index.js';
import type { Actor, Store, toolKit } from '../../core/server/index.js';

/** 流程类工具能用的格子 */
const TOOL_SLOTS: readonly string[] = ['orderWorkflow'];
const slotRow = z.object({ value: z.string().nullable() });

/**
 * 这个会话的格子：按会话的主人（actor，这一轮或这张卡片是谁的）读写；写之前先 check（核对没被停止、身份没变）。
 * 会话不在或不是这个账号的报 404，写的时候会话已删报 409。
 */
export function conversationSlot(store: Store, threadId: string, actor: Actor, check: () => Actor) {
  return (name: string): toolKit.ToolSlot => {
    if (!TOOL_SLOTS.includes(name)) throw new Error('会话里没有给工具用的这一格：' + name);
    const path = '$.' + name,
      where = 'assistant_threads.document 的 ' + name;
    return {
      where,
      read: (schema) => {
        const row = one(
          store.db,
          slotRow,
          'SELECT json_extract(document,?) AS value FROM assistant_threads WHERE id=? AND user_id=?',
          path,
          z.uuid().parse(threadId),
          actor.id,
        );
        if (!row) throw new AppError('会话不存在或不属于当前账号。', 404);
        return row.value ? parseStoredJson(schema, row.value, where + '（会话 ' + threadId + '）') : undefined;
      },
      write: (value) => {
        check();
        const changed = store.db
          .prepare('UPDATE assistant_threads SET document=json_set(document,?,json(?)),updated_at=? WHERE id=? AND user_id=?')
          .run(path, JSON.stringify(value), new Date().toISOString(), threadId, actor.id);
        if (!changed.changes) throw new AppError('会话已删除，任务未继续。', 409);
      },
    };
  };
}
