// 对外接口：别的模块只能从这里引用这个模块（归档页和删除窗在 pages.ts）
export { lifecycleWebForApp } from './services';
export { lifecycleParts } from './lifecycle-parts';
