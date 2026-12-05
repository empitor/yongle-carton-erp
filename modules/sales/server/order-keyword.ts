import type { DatabaseSync } from 'node:sqlite';
import { many } from '../../core/server/index.js';
import { rows } from '../schema/rows.js';
import { withSalesFunctions } from './read-lookups.js';

/*
 * 订单列表的关键字在库里找（order-list.ts 用）：和 modules/sales/shared/order-filter.ts 的 orderMatches 一样，
 * 单号、客户名、明细品名（按明细编号）用空格拼起来转小写，包含转小写后的关键字就算。
 * - 关键字里没有空格就落不到两栏之间，每栏单独找，不用拼整串（快一倍多）。空格前后断词，希腊字母词尾的 σ 两种找法转出来一样。
 * - SQLite 的 lower 只转 A～Z。别的字转小写后会得到的字（ｍ、σ、k……）记在 foldedChars，关键字里一个都没有时
 *   lower 和 JS 的 toLowerCase 找出来的一样；有的就按 JS 的规则转（sales_lower，又慢一倍）。
 */

/** 码位从这里起的字没有大小写（modules/sales/tests/order-list-sql.test.ts 逐个查过） */
const CASED_LIMIT = 0x20000;
/** 第一个非 ASCII 的码位 */
const NON_ASCII = 0x80;
let folded: Set<string> | undefined;
/** 非 ASCII 的字转小写后得到的字（单独转、跟在字母后面转都算）：第一次搜的时候算一次，约几十毫秒 */
function foldedChars() {
  if (folded) return folded;
  const found = new Set<string>();
  for (let code = NON_ASCII; code < CASED_LIMIT; code++) {
    const c = String.fromCodePoint(code);
    for (const lower of [c.toLowerCase(), ('A' + c).toLowerCase().slice(1)]) if (lower !== c) for (const ch of lower) found.add(ch);
  }
  folded = found;
  return found;
}
/** 这个字不管在哪儿，SQLite 的 lower 和 JS 的 toLowerCase 都不会转出它，也都不转它 */
const sameUnderLower = (c: string) =>
  !foldedChars().has(c) && c.toLowerCase() === c && ('A' + c).toLowerCase().slice(1) === c;

const idRow = rows.orders.pick({ id: true });
const names = `COALESCE((SELECT ' '||group_concat(l.product_name,' ' ORDER BY l.id) FROM order_lines l WHERE l.order_id=o.id),'')`;

/** 关键字找得到的订单编号（含已归档的，范围由调用方再圈） */
export function orderKeywordIds(db: DatabaseSync, q: string): number[] {
  const key = q.toLowerCase();
  const lower = [...key].every(sameUnderLower) ? 'lower' : 'sales_lower';
  const found = (text: string) => `instr(${lower}(${text}),?1)>0`;
  const sql = key.includes(' ')
    ? `SELECT o.id FROM orders o WHERE ${found(`o.number||' '||o.customer_name||${names}`)}`
    : `SELECT o.id FROM orders o WHERE ${found('o.number')} OR ${found('o.customer_name')}
        OR o.id IN (SELECT order_id FROM order_lines WHERE ${found('product_name')})`;
  return many(withSalesFunctions(db), idRow, sql, key).map((r) => r.id);
}
