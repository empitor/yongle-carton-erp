// 客户产品订单模块主人夹具：向共享测试夹具暴露路由保存函数 manualWrite，并封装订单表的测试写入；
// 别的模块的测试核对订单明细（order_lines）时也经这里。
import { many, one, type Store } from '../../core/server/index.js';
import { rows } from '../schema/rows.js';

export { manualWrite } from '../server/save-record.js';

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
