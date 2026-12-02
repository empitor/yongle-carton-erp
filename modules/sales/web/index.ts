// 对外接口：别的模块只能从这里引用这个模块（页面入口在 pages.ts，订单编辑窗的小入口在 editor-pages.ts）
// 首屏的搜索面板只用档案读取 salesCatalog，单独转出，免得把别的件带进首屏
export { salesCatalog } from './catalog-api';
export { salesApi } from './sales-api';
export { SalesParts } from './sales-parts';
