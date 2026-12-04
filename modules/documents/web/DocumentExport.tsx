import { DeliveryExportDialog } from './BusinessExport';
import OrderBatchDialog from './OrderBatchDialog';

type Props = { close(): void; done(message: string): void } & (
  | { kind: 'delivery'; doc: Parameters<typeof DeliveryExportDialog>[0]['doc'] }
  | { kind: 'purchase'; purchaseIds: number[] }
);

export function DocumentExport(props: Props) {
  return props.kind === 'delivery'
    ? <DeliveryExportDialog doc={props.doc} close={props.close} onDone={props.done} />
    : <OrderBatchDialog purchaseIds={props.purchaseIds} close={props.close} done={props.done} />;
}
