// 对外接口：别的模块只能从这里引用这个模块（页面入口在 pages.ts，订单编辑窗的小入口在 editor-pages.ts）
// 首屏的搜索面板只用档案读取 salesCatalogReads：它的文件只引请求，不引界面件，免得把别的件带进首屏
export { salesCatalogReads } from './catalog-reads';
export { salesWebForOverview } from './sales-web-for-overview';
export { salesParts } from './sales-parts';
