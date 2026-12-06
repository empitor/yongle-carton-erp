// 按需加载的页面入口：只给 lazy(() => import(...)) 用，平时引用走 index.ts
// AI 导入页，和收件箱页“转订单”的窗口（由装配填进插槽 InboxOrderDialog）
export { importPagesForApp } from './import-pages';
