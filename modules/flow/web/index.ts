// 对外接口：别的模块只能从这里引用这个模块（页面入口在 pages.ts）
// 库存批次的单据事实给装配填进插槽，首屏就要，单独转出
export { stockBatchFacts } from './services';
export { flowApi } from './flow-exports';
export { FlowDialogs } from './flow-dialogs';
