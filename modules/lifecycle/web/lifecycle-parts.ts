// 给别的模块列表、确认窗嵌的归档件：勾选归档恢复和删除影响，只在按需加载的页面里用
import DeletionImpact from './DeletionImpact';
import { useRecordLifecycle } from './useRecordLifecycle';

export const LifecycleParts = { DeletionImpact, useRecordLifecycle };
