import type { BusinessSlotTypes } from '../../core/web/index';
import { requestLifecycle } from './lifecycle-api';
import { lifecycleOutcome } from './lifecycle';

export async function recordLifecycle({ entity, noun, action, rows }: BusinessSlotTypes['RecordLifecycleProps']) {
  const results = await requestLifecycle(entity, action, rows);
  const name = (id: number) => {
    const row = rows.find((r) => r.id === id);
    return row?.number || row?.name || noun.noun;
  };
  return lifecycleOutcome(action, results, name, noun.unit);
}

/** 给别的模块用的归档恢复：执行服务由装配填进插槽（首屏就要），结果提示给单据列表用；和页面里的件分开放，免得带进首屏 */
export const lifecycleApi = { recordLifecycle, lifecycleOutcome };
