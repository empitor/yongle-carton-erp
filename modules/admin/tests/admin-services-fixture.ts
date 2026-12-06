// 数据管理的三样服务给别的模块的测试直接调（数据管理命令、初始化业务数据和它按登记计数、清空的两步、识别工作区管理）：
// 产品代码里只有数据管理自己用（路由、交给助手的工具），不进出口。先加载出口，登记的删除规则等和经出口时一样。
import '../server/index.js';
export { DataManagementService } from '../server/data-management-service.js';
export { BusinessReset, resetClear, resetCounts } from '../server/business-reset.js';
export { manageWorkspaces } from '../server/workspace-management.js';
