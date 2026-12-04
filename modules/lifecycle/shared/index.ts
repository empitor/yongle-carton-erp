// 对外接口：别的模块只能从这里引用这个模块
import './pages.js';
export type { DeletionImpactRow } from './deletion-headline.js';
export { lifecycleForAssistant } from './lifecycle-for-assistant.js';
export { registerDeletionBusiness } from './deletion-business.js';
