import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../http/errors.js';
import type { ModuleName } from '../records/kinds/module-names.js';
import { count } from './sqlite/sql.js';

type MaxRowId = (db: DatabaseSync) => number;
const readers = new Map<string, { owner: ModuleName; maxRowId: MaxRowId }>();

export const autoIds = {
  /** key 是 SQLite 自增序列表使用的名字，实际表的最大编号由表的主人读取。 */
  register(owner: ModuleName, key: string, maxRowId: MaxRowId): void {
    const first = readers.get(key);
    if (first) throw new AppError(`自增编号“${key}”已由${first.owner}登记。`, 500);
    readers.set(key, { owner, maxRowId });
  },
};

/**
 * 这张表下一条记录会分到的编号：和 SQLite 自己分配的一样，是用过的最大编号加一，删掉的也算。
 * 只能在写事务里用，并且紧接着用这个编号显式插入（同一连接、同步执行，中间不会被别的写入插队）。
 * 同时看 sqlite_sequence 和表里的最大编号：表还没插过行时 sqlite_sequence 没有这一行。
 */
export function nextAutoId(db: DatabaseSync, key: string): number {
  const reader = readers.get(key);
  if (!reader) throw new AppError(`自增编号“${key}”未登记。`, 500);
  const used = count(db, 'SELECT COALESCE(MAX(seq),0) FROM sqlite_sequence WHERE name=?', key);
  return Math.max(used, reader.maxRowId(db)) + 1;
}
