import { DeliveryExportDialog } from './BusinessExport';
import OrderBatchDialog from './OrderBatchDialog';
import type { DocumentExportProps, DocumentsPagesForApp } from './sockets/documents-pages-for-app';

function DocumentExport(props: DocumentExportProps) {
  return props.kind === 'delivery'
    ? <DeliveryExportDialog doc={props.doc} close={props.close} onDone={props.done} />
    : <OrderBatchDialog purchaseIds={props.purchaseIds} close={props.close} done={props.done} />;
}

/** 装配按需加载、填进插槽 DocumentExport 的导出窗 */
export const documentsPagesForApp: DocumentsPagesForApp = { DocumentExport };
