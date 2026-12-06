// 对外接口：别的模块只能从这里引用这个目录（页面入口在 pages.ts）。每家使用方一个插座值
// 首屏的搜索面板（装配）、首屏的识别服务（识别导入）用的两个只引请求，不引界面件，免得把别的件带进首屏
export { operationsWebForApp } from './operations-web-for-app';
export { operationsWebForAdmin } from './operations-web-for-admin';
export { operationsWebForDocuments } from './operations-web-for-documents';
export { operationsWebForFlow } from './operations-web-for-flow';
export { operationsWebForImport } from './operations-web-for-import';
export { operationsWebForOverview } from './operations-web-for-overview';
