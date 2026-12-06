// 对外接口：别的模块只能从这里引用这个目录（页面入口在 pages.ts）
// 首屏的搜索面板只用档案读取 operationsCatalogReads、首屏的识别服务只用订货单请求 operationsOrderBatches，
// 几家前端写金额用 operationsTextReads：这三个文件只引请求和小函数，不引界面件，免得把别的件带进首屏
export { operationsCatalogReads } from './catalog-reads';
export { operationsOrderBatches } from './order-batch-api';
export { operationsTextReads } from './text-reads';
export { operationsParts } from './operations-parts';
