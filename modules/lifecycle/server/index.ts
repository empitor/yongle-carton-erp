// 删除归档：删除引擎（预览、真删、破坏前快照）、六类档案的归档恢复和它们的地址，按类型读六类记录；
// 六类记录的读法和什么时候不能归档由业务模块经 lifecycleRegistry 登记
import './operation-labels.js';

export { DatabaseMaintenanceService, TakenSnapshot, deleteAfterSnapshot } from './database-maintenance.js';
export { deletionRouter } from './deletion-router.js';
export { archivedOrConflict, changeLifecycle, lifecycleRegistry } from './lifecycle.js';
export { lifecycleRouter } from './lifecycle-router.js';
export { businessRecords } from './records.js';
import { DatabaseMaintenanceService } from './database-maintenance.js';
import type { LifecycleForAdmin } from './sockets/lifecycle-for-admin.js';
/** 交给数据管理服务端的（插座 sockets/lifecycle-for-admin.ts）：助手的删除命令和删除预览用的删除引擎 */
export const lifecycleForAdmin: LifecycleForAdmin = { deletions: (store) => new DatabaseMaintenanceService(store) };
