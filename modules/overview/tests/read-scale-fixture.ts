// 造大量历史数据：照抄现成的行把表撑大（今日页、台账的“历史多了读的不变”测试用；量读库用 tests/support/sql-reads.ts）。
import type { SQLInputValue, StatementSync } from 'node:sqlite';
import { z } from 'zod';
import { many, type Store } from '../../core/server/index.js';

/** 造历史数据时反复用的语句，同一个库只编译一次 */
const preparedOf = new WeakMap<Store, Map<string, StatementSync>>();
export function prepared(store: Store, sql: string) {
  const known = preparedOf.get(store) ?? new Map<string, StatementSync>();
  preparedOf.set(store, known);
  const statement = known.get(sql) ?? store.db.prepare(sql);
  known.set(sql, statement);
  return statement;
}

const columnRow = z.object({ name: z.string(), type: z.string(), pk: z.number() });
/** 每张表要抄的列（自增主键除外），同一个库只查一次 */
const copiedColumns = new WeakMap<Store, Map<string, string[]>>();
/**
 * 造历史数据用：把一张表的一行照抄一份（自增主键另取，set 里的列换成给的值），返回新行的 rowid。
 * 只为把表撑大、量读法，不经业务服务，调用方自己保证抄出来的几张表之间对得上。
 */
export function copyRow(store: Store, table: string, id: number | string, set: Record<string, SQLInputValue> = {}) {
  const known = copiedColumns.get(store) ?? new Map<string, string[]>();
  copiedColumns.set(store, known);
  const columns =
    known.get(table) ??
    many(store.db, columnRow, 'PRAGMA table_info(' + table + ')')
      .filter((c) => !(c.pk === 1 && c.type === 'INTEGER'))
      .map((c) => c.name);
  known.set(table, columns);
  const values = columns.map((c) => (Object.hasOwn(set, c) ? '?' : c));
  const sql = `INSERT INTO ${table}(${columns.join(',')}) SELECT ${values.join(',')} FROM ${table} WHERE id=?`;
  const params = columns.flatMap((c) => (Object.hasOwn(set, c) ? [set[c]] : []));
  return Number(prepared(store, sql).run(...params, id).lastInsertRowid);
}
