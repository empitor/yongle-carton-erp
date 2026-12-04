// 收件记下从它新建的订单、按订单找来源收件：建表的两列和两个索引，升级步骤用同一份原文。
import { registries } from '../../core/server/index.js';

// 合并时改成第 32 步（这里、steps.ts、version.ts、升级样例 v28.json 一起改号）：第 28～31 步分给了别的几路，本工作区先按第 28 步写。
const VERSION = 28;

/*
 * 从收件新建的订单：编号和建单时的单号（单号建好以后不变，收件箱自己显示，不读订单表）。
 * 不加外键：收件箱在订单的下层，不能引订单表；订单编号不复用，订单删了编号也不会指到别的订单，读的时候按永久删除的记录显示。
 * 有订单的一定是已处理（只有订单永久删除以后恢复待处理时，两列一起清掉）。
 */
const orderId = "order_id INTEGER CHECK(order_id IS NULL OR (order_id>0 AND status='converted'))";
const orderNumber = 'order_number TEXT CHECK((order_number IS NULL)=(order_id IS NULL))';
export const inboxOrderColumns = `${orderId},
  ${orderNumber}`;
/** 按订单找来源收件：直接新建的按 order_id，转订单（AI）导入的按转进去的工作区编号 */
export const inboxOrderIndex = `CREATE INDEX inbox_order ON inbox_items(order_id) WHERE order_id IS NOT NULL;
CREATE INDEX inbox_converted_ref ON inbox_items(converted_ref) WHERE converted_ref IS NOT NULL;`;

registries.schemaDefinitions.register('收件箱', {
  steps: [{
    version: VERSION,
    name: '收件记下从它新建的订单，按订单能找到来源收件',
    up: (db) =>
      db.exec(`ALTER TABLE inbox_items ADD COLUMN ${orderId};
ALTER TABLE inbox_items ADD COLUMN ${orderNumber};
${inboxOrderIndex}`),
  }],
});
