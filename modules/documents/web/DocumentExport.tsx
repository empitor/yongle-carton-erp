import type { BusinessSlotTypes } from '../../core/web/index';
import { DeliveryExportDialog } from './BusinessExport';
import OrderBatchDialog from './OrderBatchDialog';

export function DocumentExport(props: BusinessSlotTypes['DocumentExportProps']) {
  return props.kind === 'delivery'
    ? <DeliveryExportDialog doc={props.doc} close={props.close} onDone={props.done} />
    : <OrderBatchDialog purchaseIds={props.purchaseIds} close={props.close} done={props.done} />;
}
