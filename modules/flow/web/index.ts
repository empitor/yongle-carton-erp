// 对外接口：别的模块只能从这里引用这个模块（页面入口在 pages.ts）
// 库存批次的单据事实给装配填进插槽，首屏就要；给识别导入、数据管理、业务总览的读写单据和叫法只有请求和文字，首屏的识别服务也引；窗口另放
export { flowWebForApp } from './flow-web-for-app';
export { flowWebForImport } from './flow-web-for-import';
export { flowWebForAdmin } from './flow-web-for-admin';
export { flowWebForOverview } from './flow-web-for-overview';
export { flowParts } from './flow-parts';
