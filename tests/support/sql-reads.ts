// 量读库：跑一段代码时发出了哪些语句、读出了多少行，以及一句的查询计划（“按编号读、不随数据量涨、走索引”这类测试共用）。
import { mock } from 'node:test';
import type { Store } from '../../modules/core/server/index.js';

/** 开始记：之后每次 prepare 记下语句，并数它的 all 读出的每一行、get 查到的那一行；reads 取记下的，restore 停记 */
function trace(store: Store) {
  const seen: string[] = [],
    counted: (() => number)[] = [],
    prepare = store.db.prepare.bind(store.db);
  store.db.prepare = (sql: string) => {
    seen.push(sql);
    const statement = prepare(sql);
    const all = mock.method(statement, 'all'),
      get = mock.method(statement, 'get');
    counted.push(
      () =>
        all.mock.calls.reduce((n, c) => n + (Array.isArray(c.result) ? c.result.length : 0), 0) +
        get.mock.calls.filter((c) => c.result !== undefined).length,
    );
    return statement;
  };
  return {
    reads: () => ({ seen, rows: counted.reduce((n, rows) => n + rows(), 0) }),
    restore: () => {
      store.db.prepare = prepare;
    },
  };
}

/** 跑 run 时发出的语句（按 prepare 的顺序）、读出的行数和 run 的结果 */
export function readsOf<T>(store: Store, run: () => T) {
  const traced = trace(store);
  try {
    const result = run();
    return { ...traced.reads(), result };
  } finally {
    traced.restore();
  }
}

/** 同 readsOf，run 是异步的：等它办完再收 */
export async function readsOfAsync<T>(store: Store, run: () => Promise<T>) {
  const traced = trace(store);
  try {
    const result = await run();
    return { ...traced.reads(), result };
  } finally {
    traced.restore();
  }
}

/** 一句的查询计划（参数都填 fill，不执行），各步用“ | ”连起来 */
export const planOf = (store: Store, sql: string, fill: string | number = 1) =>
  store.db
    .prepare('EXPLAIN QUERY PLAN ' + sql)
    .all(...Array<string | number>((sql.match(/\?/g) || []).length).fill(fill))
    .map((r) => String(r.detail))
    .join(' | ');
