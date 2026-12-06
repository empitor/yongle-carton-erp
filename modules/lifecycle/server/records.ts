import type { Store } from '../../core/server/index.js';
import { AppError } from '../../core/server/index.js';
import type { BusinessRecordOf, RecordEntity } from '../shared/record-types.js';
import type { ModuleName, RecordReader } from './sockets/lifecycle-registry.js';

/** 各类记录的读法：由记录的主人加载时登记（各自的 deletion.ts），这里不引业务模块；没登记的两项都空着 */
const readers: { [E in RecordEntity]: { module?: ModuleName; read?: RecordReader<E> } } = {
  customers: {},
  products: {},
  orders: {},
  suppliers: {},
  purchases: {},
  stock_items: {},
};

/** 登记一类记录怎么读；已经登记过同一类就报错（同一模块再登记也报），不悄悄盖掉 */
export function registerRecordReader<E extends RecordEntity>(module: ModuleName, entity: E, read: RecordReader<E>) {
  const slot = readers[entity];
  if (slot.module) throw new AppError('“' + entity + '”记录的读取方式已由' + slot.module + '登记，不能再登记一次。', 500);
  slot.module = module;
  slot.read = read;
}

/**
 * 归档前按类型取一条客户、产品、订单、供应商、采购单或库存品。
 * 读法由各类记录的主人登记，这里统一一个入口。
 */
export function businessRecord<E extends RecordEntity>(
  store: Store,
  entity: E,
  id: number,
  includeArchived = false,
): BusinessRecordOf[E] | undefined {
  return businessRecords(store, entity, [id], includeArchived).at(0);
}

/** 按编号读这几条；ids 不给读全部（数据管理、助手列表用）。没登记读法就报错，不当成没有记录 */
export function businessRecords<E extends RecordEntity>(
  store: Store,
  entity: E,
  ids?: readonly number[],
  includeArchived = false,
): BusinessRecordOf[E][] {
  const read = readers[entity].read;
  if (!read) throw new AppError('读取“' + entity + '”记录前没有模块登记读取方式，可能是所属模块没有加载。', 500);
  if (ids && !ids.length) return [];
  return read(store, includeArchived, ids);
}
