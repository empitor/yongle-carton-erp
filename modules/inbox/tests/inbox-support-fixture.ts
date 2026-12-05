// 收件箱模块主人夹具：别的模块的测试核对收件箱里收到了什么时经这里，封装 inbox_items 的直接 SQL。
import { many, type Store } from '../../core/server/index.js';
import { rows } from '../schema/rows.js';

/** 收件箱消息（inbox_items）全部列，按编号；条数用 .length */
export const inboxItemRows = (store: Store) => many(store.db, rows.inbox_items, 'SELECT * FROM inbox_items ORDER BY id');
