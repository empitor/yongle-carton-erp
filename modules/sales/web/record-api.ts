import type { RecordStatusAction, RecordsApi } from '../shared/index.js';
import { call } from '../../core/web/index';

const records = call<RecordsApi>();

/** 能按一条读的档案（供应商服务端没有单条读的地址）：读回来的样子 */
type RecordById = {
  customers: RecordsApi['GET /customers/:id']['response'];
  products: RecordsApi['GET /products/:id']['response'];
  orders: RecordsApi['GET /orders/:id']['response'];
};
const recordReaders: { [E in keyof RecordById]: (id: number | string) => Promise<RecordById[E]> } = {
  customers: (id) => records('GET /customers/:id', { params: { id } }),
  products: (id) => records('GET /products/:id', { params: { id } }),
  orders: (id) => records('GET /orders/:id', { params: { id } }),
};

/** 一条档案；能看这条的账号都能读，含已归档的 */
export const readRecord = <E extends keyof RecordById>(entity: E, id: number | string) => recordReaders[entity](id);

/**
 * 改订单状态（确认订单、退回待确认、取消、恢复为待确认）：各是一个动作，POST /api/orders/:id/<动作>，
 * 带读到时的版本号；取消要原因（记进修改历史）。整张保存不改状态。今日页的“确认订单”和订单详情的按钮都走这里。
 */
export function changeOrderStatus(row: { id: number; version: number }, action: RecordStatusAction, reason?: string) {
  return records(`POST /orders/:id/${action}`, {
    params: { id: row.id },
    body: { expectedVersion: row.version, requestId: crypto.randomUUID(), ...(reason ? { reason } : {}) },
  });
}
