// 对外接口：别的模块只能从这里引用这个模块
import './page-routes.js';
export type { DeletionImpactRow } from './deletion-headline.js';
export { lifecycleReads } from './lifecycle-reads.js';
export { registerDeletionBusiness } from './deletion-business.js';
