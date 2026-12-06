// 交给装配前端的（插座 sockets/operations-web-for-app.ts），经 index.ts 对外：首屏的搜索面板读档案。只引请求，不引界面件
import { operationsCatalog } from './catalog-api';
import type { OperationsWebForApp } from './sockets/operations-web-for-app';

export const operationsWebForApp: OperationsWebForApp = { catalog: operationsCatalog };
