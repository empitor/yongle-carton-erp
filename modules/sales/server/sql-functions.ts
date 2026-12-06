import type { DatabaseSync } from 'node:sqlite';
import { nameKey } from '../../core/shared/index.js';
import { inputRules } from '../../core/server/index.js';

const { looseKey } = inputRules;

// 查重（read-lookups.ts）比名称用的 SQL 函数，装在业务库连接上。

const registeredKeys = new WeakSet<DatabaseSync>();
/** 在这条连接上装客户产品订单 SQL 里用的 JS 函数：查重的比较键、名称键（转小写用基础装好的 unicode_lower） */
export function withSalesFunctions(db: DatabaseSync): DatabaseSync {
  if (!registeredKeys.has(db)) {
    db.function('sales_compare_key', { deterministic: true }, (v) => v == null ? null : looseKey(String(v)));
    db.function('sales_name_key', { deterministic: true }, (v) => v == null ? null : nameKey(String(v)));
    registeredKeys.add(db);
  }
  return db;
}
