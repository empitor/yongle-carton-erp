// 对外接口：别的模块只能从这里引用这个模块（归档页和删除窗在 pages.ts）
export { lifecycleApi } from './services';
export { LifecycleParts } from './lifecycle-parts';
export type { LifecycleAction } from './lifecycle';
export type { TrashSelection } from './TrashPage';
