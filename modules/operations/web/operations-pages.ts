// 装配按需加载的采购库存页和发起采购窗，合成插座值经 pages.ts 对外
import OperationsPage from './OperationsPage';
import PurchaseLaunch from './PurchaseLaunch';
import type { OperationsPagesForApp } from './sockets/operations-pages-for-app';

export const operationsPagesForApp: OperationsPagesForApp = { OperationsPage, PurchaseLaunch };
