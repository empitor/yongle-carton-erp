import { useEffect, useEffectEvent, useState } from 'react';
import { Pencil } from 'lucide-react';
import { emit, notify } from './events';
import { useAction } from './data-hooks';
import ConfirmDialog from './ConfirmDialog';
import { FormField, FormSection } from './Editor';
import type { RecordDialog } from './slots';
import { BusinessSlots } from './business-slots';
import type { RecordAction } from './Actions';
import type { ListPanelProps } from './BusinessRecords';
import type { RecordPlan } from './record-slot-data';
import type { ActionContext, ActionLists } from './record-action-types';

type Cancelling = { title: string; message: string; label: string; done: string };
type Options<R, StatusAction extends string> = ListPanelProps<R> & {
  plan: RecordPlan | null;
  build: (context: ActionContext<R, StatusAction>, live: boolean) => ActionLists;
  change?: (row: R, action: NoInfer<StatusAction> | 'cancel', reason?: string) => Promise<unknown>;
  secondaryCount?: number;
};

function CancelRecord({ cancelling, reason, setReason, working, error, cancel, close }: {
  cancelling: Cancelling; reason: string; setReason(reason: string): void; working: boolean;
  error: string; cancel(cancelling: Cancelling): void; close(): void;
}) {
  return (
<ConfirmDialog
          title={cancelling.title}
          confirmLabel={cancelling.label}
          // 这一步本身就是“取消订单 / 取消采购单”，退出写“不取消”，免得两个“取消”挨着分不清
          cancelLabel="不取消"
          danger
          size="md"
          busy={working}
          disabled={!reason.trim()}
          error={error}
          onConfirm={() => cancel(cancelling)}
          close={close}
        >
          <p>{cancelling.message}</p>
          <FormSection columns={1}>
            <FormField label="取消原因" required span="full">
              <textarea aria-label="取消原因" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
            </FormField>
          </FormSection>
        </ConfirmDialog>
  );
}

function useStatusActions<R extends { id: number }, StatusAction extends string>(options: Options<R, StatusAction>) {
  const { row, canEdit, archived } = options;
  const [dialog, setDialog] = useState<RecordDialog | null>(null),
    [cancelling, setCancelling] = useState<Cancelling | null>(null),
    [reason, setReason] = useState('');
  const status = useAction(),
    cancelAction = useAction();
  const working = status.busy || cancelAction.busy;
  // 换了一条记录才清掉上一条没办成的说明
  const clearStatus = useEffectEvent(() => status.clear());
  useEffect(() => clearStatus(), [row.id]);
  const change = (action: StatusAction | 'cancel', reason?: string) => options.change?.(row, action, reason);
  const saveStatus = (action: StatusAction, message: string) =>
    void status.run(async () => {
      await change(action);
      emit('erp-business-changed');
      notify(message);
    });
  const ask = (title: string, message: string, label: string, done: string) => {
    setReason('');
    cancelAction.clear();
    setCancelling({ title, message, label, done });
  };
  const cancel = (c: Cancelling) =>
    void cancelAction.run(async () => {
      await change('cancel', reason.trim());
      setCancelling(null);
      emit('erp-business-changed');
      notify(c.done);
    });

  const dialogs = (
    <>
      {cancelling && <CancelRecord {...{ cancelling, reason, setReason, working, cancel }} error={cancelAction.error} close={() => setCancelling(null)} />}
      {dialog && <BusinessSlots.RecordDialog dialog={dialog} close={() => setDialog(null)} done={(message) => { setDialog(null); notify(message); }} />}
    </>
  );
  return { working, saveStatus, ask, setDialog, dialogs, error: status.error, live: canEdit && !archived };
}

export function useBusinessRecordActions<R extends { id: number }, StatusAction extends string>(options: Options<R, StatusAction>) {
  const { row, archived, canEdit, superMode, localAdmin, busy, onEdit, onLifecycle, onHistory, onDelete, onMove, plan } = options;
  const { dialogs, error, live, ...status } = useStatusActions(options);
  const edit: RecordAction = {
    label: '编辑',
    icon: <Pencil size={14} aria-hidden="true" />,
    hidden: !(canEdit && (!archived || superMode)),
    onClick: onEdit,
  };
  const manage: RecordAction[] = [
    { label: archived ? '恢复' : '归档', disabled: !canEdit || busy, onClick: onLifecycle },
    { label: '关联记录与修改历史', onClick: onHistory },
    { label: '删除', danger: true, hidden: !(localAdmin || superMode), disabled: busy, onClick: onDelete },
  ];

  const context: ActionContext<R, StatusAction> = { row, plan, ...status, localAdmin, onEdit, edit };
  const { steps, extra, danger, leadEdit } = options.build(context, live);
  const move: RecordAction | null = live && onMove ? { label: '出入库 / 盘点', onClick: onMove } : null;
  const keep = options.secondaryCount ?? 1;
  const secondary = [...(leadEdit ? [edit] : []), ...(move ? [move] : []), ...steps.slice(1, keep)].filter((a) => !a.hidden);
  const more = [...secondary.slice(2), ...steps.slice(keep), ...extra, ...manage.filter((a) => !a.danger), ...danger, ...manage.filter((a) => a.danger)];
  return { primary: steps.slice(0, 1), secondary: secondary.slice(0, 2), more, dialogs, error };
}
