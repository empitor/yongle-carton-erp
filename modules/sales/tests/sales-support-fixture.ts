// 客户产品订单模块主人夹具：向共享测试夹具暴露路由保存函数 manualWrite，并封装订单表的测试写入；
// 别的模块的测试核对订单明细（order_lines）、读带送货和备料进度的订单（trackedOrder、trackOrders）、直接调订单状态动作（changeOrderStatus）、
// 直接加删唛头（MarkService）时也经这里，这几样不在出口。
import type { SQLInputValue } from 'node:sqlite';
import { z } from 'zod';
import { many, one, type Store } from '../../core/server/index.js';
import { rows } from '../schema/rows.js';

// 先加载出口：保留它的登记（删除规则、业务钩子这些），只引 trackedOrder 的测试也和原来经出口时一样
import '../server/index.js';

export { manualWrite } from '../server/save-record.js';
export { trackOrders, trackedOrder } from '../server/tracked-orders.js';
export { changeOrderStatus } from '../server/order-status.js';
export { MarkService } from '../server/product-marks.js';
// 只在一端的：补出来的默认厂区名、由单据推进的订单状态，产品附属关系的归组（前端）
export { DEFAULT_SITE_NAME } from '../server/customer-sites.js';
export { derivedOrderStatuses } from '../server/save-order.js';
export { descendantIds, nestByFamily } from '../web/product-family.js';

/** 模拟只在组装订单时才会发现的坏数据，用来验证查询没有组装无关订单。 */
export function damageOrderCost(store: Store, id: number) {
  store.db.prepare('UPDATE orders SET cost_estimate=? WHERE id=?').run('{"basis":[]}', id);
}

/** 批量造 count 张已确认订单和各 1 条明细（不经业务保存，用于测读取语句条数不随订单量增长） */
export function seedBulkOrders(store: Store, customerId: number, productId: number, count: number) {
  const db = store.db;
  const insertOrder = db.prepare(
    "INSERT INTO orders(id,number,customer_id,customer_name,order_date,delivery_date,status,notes,total_cents,created_at,updated_at) VALUES(?,?,?,?,'2026-10-01','2026-10-30','已确认','',0,'t','t')",
  );
  const insertLine = db.prepare(
    "INSERT INTO order_lines(order_id,product_id,product_name,specification,quantity,unit_price_e4) VALUES(?,?,'虚构','',100,10000)",
  );
  const created: { orderId: number; lineId: number }[] = [];
  db.exec('BEGIN');
  try {
    for (let i = 1; i <= count; i++) {
      insertOrder.run(i, 'B-' + i, customerId, '虚构客户');
      const lineId = Number(insertLine.run(i, productId).lastInsertRowid);
      created.push({ orderId: i, lineId });
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return created;
}

/** 订单明细（order_lines）全部列，按编号；连没有订单挂着的也算（核对删除后没留下明细）。条数用 .length */
export const orderLineRows = (store: Store) => many(store.db, rows.order_lines, 'SELECT * FROM order_lines ORDER BY id');

/**
 * 有人直接改了库：把几张订单全部明细的单价（万分之一元整数 unit_price_e4）改掉，不重算合计、不连带送货单。
 * 给单据流转测“出库以后订单单价变了，更正时沿用出库时的单价”用（不经订单保存，免得带上保存时的校验和连带）。
 */
export function repriceOrderLines(store: Store, orderIds: readonly number[], unitPriceE4: number) {
  for (const id of orderIds) store.db.prepare('UPDATE order_lines SET unit_price_e4=? WHERE order_id=?').run(unitPriceE4, id);
}

/** 有人直接改了库：把订单状态改成 status（造旧状态、人工取消），不重算、不加版本号、不留审计 */
export function forceOrderStatus(store: Store, id: number, status: string) {
  store.db.prepare('UPDATE orders SET status=? WHERE id=?').run(status, id);
}

/** 订单那一行的全部列（含视图里换算过的税率按库里存法 tax_rate_bp 万分比整数）；没有是 undefined */
export const orderRow = (store: Store, id: number) => one(store.db, rows.orders, 'SELECT * FROM orders WHERE id=?', id);

/**
 * 有人直接改了库（或升级写出的老样子）：照给的值改订单的税率列（tax_rate_bp 万分比整数、tax_mode、tax_text 原话），
 * lineTaxText 给了就把这张订单全部明细的税率原话也改成它；不经保存校验、不加版本号
 */
export function storeOrderTax(
  store: Store,
  id: number,
  order: Partial<Record<'tax_rate_bp', number> & Record<'tax_mode' | 'tax_text', string>>,
  lineTaxText?: string,
) {
  if (order.tax_rate_bp !== undefined) store.db.prepare('UPDATE orders SET tax_rate_bp=? WHERE id=?').run(order.tax_rate_bp, id);
  if (order.tax_mode !== undefined) store.db.prepare('UPDATE orders SET tax_mode=? WHERE id=?').run(order.tax_mode, id);
  if (order.tax_text !== undefined) store.db.prepare('UPDATE orders SET tax_text=? WHERE id=?').run(order.tax_text, id);
  if (lineTaxText !== undefined) store.db.prepare('UPDATE order_lines SET tax_text=? WHERE order_id=?').run(lineTaxText, id);
}

/** 唛头原文件（mark_files）除文件内容外的全部列，按摘要排；条数用 .length（核对删产品后没人用的原文件删掉了） */
export const markFileRows = (store: Store) => {
  const row = rows.mark_files.omit({ content: true });
  return many(store.db, row, 'SELECT ' + Object.keys(row.shape).join(',') + ' FROM mark_files ORDER BY sha256');
};

/** 产品那一行的全部列（核对库里真存的是 NULL、附属关系 parent_product_id 等）；没有是 undefined */
export const productRow = (store: Store, id: number) => one(store.db, rows.products, 'SELECT * FROM products WHERE id=?', id);

/** 全部产品行（按编号），连已归档的；核对删除后还剩哪些、附属关系怎么样 */
export const productRows = (store: Store) => many(store.db, rows.products, 'SELECT * FROM products ORDER BY id');

/** 有人直接改了库：订单合计（total_cents）多记 cents 分、和明细对不上，不加版本号（核对删后重算能校正回来） */
export function skewOrderTotal(store: Store, id: number, cents = 1) {
  store.db.prepare('UPDATE orders SET total_cents=total_cents+? WHERE id=?').run(cents, id);
}

/** 某个客户名下的厂区行（customer_sites 全部列，按编号）；客户删掉后核对厂区也一起删了 */
export const customerSiteRows = (store: Store, customerId: number) =>
  many(store.db, rows.customer_sites, 'SELECT * FROM customer_sites WHERE customer_id=? ORDER BY id', customerId);

/** 全部唛头（product_marks 全部列，按编号），连产品已删掉的也数；条数用 .length（核对删产品后唛头一起删了） */
export const productMarkRows = (store: Store) => many(store.db, rows.product_marks, 'SELECT * FROM product_marks ORDER BY id');

/** 有人直接改了库：把产品的客户型号（customer_product_code）改成 code，不经保存的查重、不加版本号（造出两个产品同一型号） */
export function forceProductCode(store: Store, id: number, code: string) {
  store.db.prepare('UPDATE products SET customer_product_code=? WHERE id=?').run(code, id);
}

/**
 * 有人直接改了库（或升级前留下的老问题）：先关外键再把产品的“附属于”（parent_product_id）改成 parentId，
 * 可以指向不存在的产品（造一条库里别处的坏外键），写完外键检查重新打开
 */
export function forceProductParent(store: Store, id: number, parentId: number) {
  store.db.exec('PRAGMA foreign_keys=OFF');
  try {
    store.db.prepare('UPDATE products SET parent_product_id=? WHERE id=?').run(parentId, id);
  } finally {
    store.db.exec('PRAGMA foreign_keys=ON');
  }
}

/** 抄订单表的一行：自增编号另取，set 里的列换成给的值，算出来的列（建表里 GENERATED 的）不抄；返回新编号 */
function copySalesRow(store: Store, table: 'orders' | 'order_lines', id: number, set: Record<string, SQLInputValue>) {
  const columns = many(store.db, z.object({ name: z.string() }), 'PRAGMA table_info(' + table + ')')
    .map((c) => c.name)
    .filter((c) => c !== 'id');
  const values = columns.map((c) => (Object.hasOwn(set, c) ? '?' : c));
  const params = columns.flatMap((c) => (Object.hasOwn(set, c) ? [set[c]] : []));
  const sql = `INSERT INTO ${table}(${columns.join(',')}) SELECT ${values.join(',')} FROM ${table} WHERE id=?`;
  return Number(store.db.prepare(sql).run(...params, id).lastInsertRowid);
}

/**
 * 造历史数据（不经订单保存，量读测试把表撑大）：把一张订单和它的全部明细照抄一份，单号后面加 suffix；
 * 返回新订单编号和新明细编号（和原明细同序）。状态、金额、日期都和原订单一样。
 */
export function copyOrder(store: Store, id: number, suffix: string) {
  const original = orderRow(store, id);
  if (!original) throw new Error('测试数据：没有订单 ' + id);
  const copied = copySalesRow(store, 'orders', id, { number: original.number + suffix });
  const lines = many(store.db, rows.order_lines.pick({ id: true }), 'SELECT id FROM order_lines WHERE order_id=? ORDER BY id', id);
  return { id: copied, lineIds: lines.map((l) => copySalesRow(store, 'order_lines', l.id, { order_id: copied })) };
}

/** 整表重算订单合计的那句（给监听 db.prepare 的测试核对“改一张订单不整表改合计”）；写法改了只改这里 */
export const isWholeOrderTotalsUpdate = (sql: string) => sql.startsWith('UPDATE orders SET total_cents=(SELECT');

/** 虚构故障：删订单行时库直接报“虚构：删订单失败”（测删除半路出错整单回滚）；交回撤掉故障的函数 */
export function failOrderDelete(store: Store) {
  store.db.exec("CREATE TRIGGER fail_order_delete BEFORE DELETE ON orders BEGIN SELECT RAISE(ABORT,'虚构：删订单失败'); END");
  return () => store.db.exec('DROP TRIGGER fail_order_delete');
}

/**
 * 虚构故障：写进一行订单明细后库报“虚构：写订单明细失败”。onInsert 每写一行先调一次（数写到第几行才出错）；
 * keepRows 为真用 RAISE(FAIL)：本条语句已写的行留着，交给调用方的保存点、事务回滚（默认 ABORT，本条语句先撤掉）。交回撤掉故障的函数
 */
export function failOrderLineInsert(store: Store, options: { keepRows?: boolean; onInsert?: () => void } = {}) {
  const { keepRows = false, onInsert } = options;
  if (onInsert)
    store.db.function('fail_order_line_noted', () => {
      onInsert();
      return 0;
    });
  const noted = onInsert ? 'SELECT fail_order_line_noted(); ' : '';
  const raise = keepRows ? "RAISE(FAIL,'虚构：写订单明细失败')" : "RAISE(ABORT,'虚构：写订单明细失败')";
  store.db.exec('CREATE TRIGGER fail_order_line_insert AFTER INSERT ON order_lines BEGIN ' + noted + 'SELECT ' + raise + '; END');
  return () => store.db.exec('DROP TRIGGER fail_order_line_insert');
}
