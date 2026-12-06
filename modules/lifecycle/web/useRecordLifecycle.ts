import { errorMessage } from '../../core/shared/index';
import { emit, useAction, useSlots, type RecordKitTypes } from '../../core/web/index';
import type { RecordEntity } from '../shared/deletion-business.js';
import type { RecordLifecycleRequest } from './sockets/lifecycle-parts';
import type { LifecycleWebForApp } from './sockets/lifecycle-web-for-app';

/** 批量归档恢复：档案和单据同一个批量接口、同一套说法；全办成页面提示一次，有没办成的只在列表上方说一次，不再交给页面重复 */
export function useRecordLifecycle<R extends RecordLifecycleRequest['rows'][number]>(
  o: RecordKitTypes['LifecycleOptions'] & { entity: RecordEntity },
) {
  const lifecycle = useAction();
  // 执行服务是本模块的 lifecycleWebForApp.recordLifecycle，经装配填进插槽（和页面里的件分开放，免得带进首屏）
  const request: LifecycleWebForApp['recordLifecycle'] | undefined = useSlots().recordLifecycle;
  const execute = (selection: { action: 'archive' | 'restore'; rows: R[] }) =>
    void lifecycle.run(async () => {
      try {
        if (!request) throw new Error('归档入口没有装上，请刷新页面后重试。');
        const outcome = await request({ ...o, ...selection });
        o.setMessage(outcome.problem, outcome.tone);
        o.setSelected(outcome.failed.map((r) => r.id));
        emit('erp-business-changed');
        o.changed(outcome.notice || undefined);
      } catch (e) {
        o.setMessage(errorMessage(e));
      }
    });
  return { busy: lifecycle.busy, execute };
}
