// 客户产品订单模块主人夹具：向共享测试夹具暴露路由保存函数 manualWrite，并封装订单表的测试写入。
import type { Store } from '../../core/server/index.js';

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
