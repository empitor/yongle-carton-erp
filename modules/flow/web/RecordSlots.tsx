import type { ComponentProps } from 'react';
import { FormMessage, Loading, ManagementDialog, useLoad } from '../../core/web/index';
import type { CompletionInfoProps } from './sockets/flow-pages';
import CorrectionDialog from './CorrectionDialog';
import DocumentInfoDialog from './DocumentInfoDialog';
import { infoSavedMessage } from './flow-words';
import { readFlow } from './flow-api';
import type { FlowPages } from './sockets/flow-pages';

export function ArrivalCorrection({ id, close, done }: ComponentProps<FlowPages['ArrivalCorrection']>) {
  return <CorrectionDialog kind="arrival" id={id} close={close} done={(result) => done(result.summary)} />;
}

export function CompletionInfoDialog({ id, version, handler, notes, number, date, close, done }: CompletionInfoProps) {
  const loaded = useLoad(number === undefined || date === undefined ? String(id) : null, () => readFlow(id));
  const info = number !== undefined && date !== undefined ? { number, date } : loaded.data;
  if (!info) {
    return (
      <ManagementDialog title="编辑批次备注" size="sm" close={close}>
        {loaded.error ? <FormMessage>{loaded.error}</FormMessage> : <Loading what="完工单" />}
      </ManagementDialog>
    );
  }
  return (
    <DocumentInfoDialog
      doc={{ id, version, kind: 'production', operator: handler, notes, number: info.number, date: info.date }}
      close={close}
      saved={(result) => done(infoSavedMessage('production', result))}
    />
  );
}
