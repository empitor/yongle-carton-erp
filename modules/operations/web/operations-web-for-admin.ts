// 交给数据管理前端的（插座 sockets/operations-web-for-admin.ts），经 index.ts 对外：出入库 / 盘点窗（和库存页同一个窗口）
import { MovementDialog } from './MovementDialog';
import type { OperationsWebForAdmin } from './sockets/operations-web-for-admin';

export const operationsWebForAdmin: OperationsWebForAdmin = { MovementDialog };
