// 加载补丁脚本（scripts/linux/ 下的 .mjs）共用的准备：类型在脚本旁边同名的 .d.mts 里，这里按需导入、转出类型。
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));

export type { SchemaState } from '../../scripts/linux/patch-logic.mjs';
export type { RollbackContext, RollbackIo } from '../../scripts/linux/patch-rollback.mjs';

/** scripts/linux/patch-logic.mjs（apply-patch.mjs 的纯逻辑部分） */
export const patchLogic = () => import('../../scripts/linux/patch-logic.mjs');
/** scripts/linux/patch-rollback.mjs（回滚时换回配置库） */
export const patchRollback = () => import('../../scripts/linux/patch-rollback.mjs');
