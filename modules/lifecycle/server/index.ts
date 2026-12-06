// 删除归档：删除引擎（预览、真删、破坏前快照）、六类档案的归档恢复和它们的地址，按类型读六类记录；
// 六类记录的读法和什么时候不能归档由业务模块经 lifecycleRegistry 登记
import './operation-labels.js';

export { lifecycleRegistry } from './lifecycle.js';
export type { TakenSnapshot } from './sockets/lifecycle-for-sales.js';
import { DatabaseMaintenanceService, TakenSnapshot, deleteAfterSnapshot } from './database-maintenance.js';
import { deletionRouter } from './deletion-router.js';
import { archivedOrConflict, changeLifecycle } from './lifecycle.js';
import { lifecycleRouter } from './lifecycle-router.js';
import { businessRecords } from './records.js';
import type { LifecycleForAdmin } from './sockets/lifecycle-for-admin.js';
import type { LifecycleForApp } from './sockets/lifecycle-for-app.js';
import type { LifecycleForFlow } from './sockets/lifecycle-for-flow.js';
import type { LifecycleForOverview } from './sockets/lifecycle-for-overview.js';
import type { LifecycleForSales } from './sockets/lifecycle-for-sales.js';
/**
 * 交给数据管理服务端的（插座 sockets/lifecycle-for-admin.ts）：助手的删除命令和删除预览用的删除引擎，
 * 数据管理的列表按类型读档案，归档、恢复
 */
export const lifecycleForAdmin: LifecycleForAdmin = {
  deletions: (store) => new DatabaseMaintenanceService(store),
  businessRecords,
  changeLifecycle,
  archivedOrConflict,
};
/** 交给业务总览服务端的（插座 sockets/lifecycle-for-overview.ts）：记录详情的上下文按类型读档案 */
export const lifecycleForOverview: LifecycleForOverview = { businessRecords };
/** 交给客户产品订单服务端的（插座 sockets/lifecycle-for-sales.ts）：本机管理员改订单前拍整库快照 */
export const lifecycleForSales: LifecycleForSales = { takeSnapshot: (store, reason) => TakenSnapshot.take(store, reason) };
/** 交给单据流转服务端的（插座 sockets/lifecycle-for-flow.ts）：改订单连带整张删送货单，用改订单前拍好的快照 */
export const lifecycleForFlow: LifecycleForFlow = {
  deletions: (store) => {
    const engine = new DatabaseMaintenanceService(store);
    return {
      preview: (selection, who) => engine.preview(selection, who),
      deleteAfterSnapshot: (raw, who, binding, snapshot) => deleteAfterSnapshot(engine, raw, who, binding, snapshot),
    };
  },
};
/** 交给装配的两组地址（插座 sockets/lifecycle-for-app.ts）：业务界面的删除、六类档案的批量归档恢复 */
export const lifecycleForApp: LifecycleForApp = { deletionRouter, lifecycleRouter };
