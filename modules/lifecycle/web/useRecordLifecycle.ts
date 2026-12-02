import { errorMessage } from '../../core/shared/index';
import { emit, useAction, useSlots, type BusinessSlotTypes, type RecordKitTypes } from '../../core/web/index';

/** 批量归档恢复：档案和单据同一个批量接口、同一套说法；全办成页面提示一次，有没办成的只在列表上方说一次，不再交给页面重复 */
export function useRecordLifecycle<R extends BusinessSlotTypes['RecordLifecycleProps']['rows'][number]>(o: RecordKitTypes['LifecycleOptions']) {
  const lifecycle = useAction();
  const request = useSlots().recordLifecycle;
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
