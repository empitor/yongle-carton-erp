// 删除归档模块主人夹具：别的模块的测试直接起删除引擎（DatabaseMaintenanceService）、直接调归档恢复（changeLifecycle）、
// 按类型读档案（businessRecords）时经这里，这几样不在出口。
// 先加载出口：保留它的登记（操作名这些），和原来经出口引时一样
import '../server/index.js';

export { DatabaseMaintenanceService } from '../server/database-maintenance.js';
export { changeLifecycle } from '../server/lifecycle.js';
export { businessRecords } from '../server/records.js';
