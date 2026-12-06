// 收件箱模块主人夹具：别的模块的测试核对收件箱里收到了什么时经这里，封装 inbox_items 的直接 SQL；
// 要自己给加解密、连假服务端的机器人设置库和连接（BotSettings、inboxBots，测试和界面实测脚本用）也经这里，这两样不在出口。
import { many, type Store } from '../../core/server/index.js';
import { rows } from '../schema/rows.js';

export { inboxBots } from '../server/bots/manager.js';
export { BotSettings } from '../server/bots/settings.js';

/** 收件箱消息（inbox_items）全部列，按编号；条数用 .length */
export const inboxItemRows = (store: Store) => many(store.db, rows.inbox_items, 'SELECT * FROM inbox_items ORDER BY id');

/**
 * 写入一条已转走的文字收件（手动添加、经手人 tester）：convertedKind 转成什么，convertedRef 转成的那份
 * （转进识别导入的是工作区编号）。给别的模块测“按转走记录查出订单”的读法，返回收件编号。
 */
export function seedConvertedItem(store: Store, convertedKind: string, convertedRef: string, text: string) {
  const at = '2026-12-04T08:00:00Z';
  const result = store.db
    .prepare(
      `INSERT INTO inbox_items(channel,external_id,kind,text,status,converted_kind,converted_ref,handled_by,handled_at,received_at,created_at)
       VALUES('manual',?,'text',?,'converted',?,?,'tester',?,?,?)`,
    )
    .run('fictional-' + convertedRef, text, convertedKind, convertedRef, at, at, at);
  return Number(result.lastInsertRowid);
}
