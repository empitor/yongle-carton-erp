// 给别的模块列表、确认窗嵌的归档件：勾选归档恢复、办完怎么说和删除影响，只在按需加载的页面里用
import DeletionImpact from './DeletionImpact';
import { lifecycleOutcome } from './lifecycle';
import type { LifecycleParts } from './sockets/lifecycle-parts';
import { useRecordLifecycle } from './useRecordLifecycle';

export const lifecycleParts: LifecycleParts = { useRecordLifecycle, lifecycleOutcome, DeletionImpact };
