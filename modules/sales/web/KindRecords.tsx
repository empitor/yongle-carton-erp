import { pageParams } from '../../core/shared/index';
import { type BusinessRecordProps, type RecordListDefinition, RecordKit } from '../../core/web/index';
import { lifecycleParts } from '../../lifecycle/web/index';
import { customerBulk, orderBulk, productBulk, type SalesDialog } from './BulkActions';
import { orderHead, productHead, OrderCells, ProductCells } from './record-columns';
import RecordPanel from './RecordPanel';
import { readRecord } from './record-api';
import { useRecordFamily } from './useProductFamily';
import type { RecordEditor } from './RecordEditors';
import type { RecordRowOf } from './record-rows';
import type { RecordLists } from './useRecordLists';
import { SalesSlot } from './slots';

/** 列表里开的窗：修改历史、永久删除 */
const dialogs = { history: SalesSlot.RecordContext, remove: SalesSlot.DeleteRecords };

/** 订单、客户、产品三种列表：订单页、客户页、产品页和归档页里这三类用 */
export type ListKind = 'orders' | 'customers' | 'products';

/** 三种列表各自的行（客户、产品按搜索词和范围筛过） */
type KindRows = Pick<RecordLists, 'orders' | 'customerRows' | 'productRows'>;

/** 每种列表的行 */
const rowsOf: { [K in ListKind]: (lists: KindRows) => RecordRowOf[K][] } = {
  orders: (lists) => lists.orders,
  customers: (lists) => lists.customerRows,
  products: (lists) => lists.productRows,
};
/** 点“编辑”打开哪个编辑窗 */
const editorOf: { [K in ListKind]: (value: RecordRowOf[K]) => RecordEditor } = {
  orders: (value) => ({ kind: 'orders', value }),
  customers: (value) => ({ kind: 'customers', value }),
  products: (value) => ({ kind: 'products', value }),
};

const definitions: { [K in ListKind]: RecordListDefinition<RecordRowOf[K], SalesDialog> } = {
  orders: { noun: '订单', unit: '张', read: (id) => readRecord('orders', id), routeId: (hash) => pageParams('orders', hash).order,
    dueDate: (row) => row.deliveryDate,
    refreshDetail: true, head: orderHead, cells: OrderCells, panel: (props) => <RecordPanel entity="orders" {...props} />, bulk: orderBulk },
  customers: { noun: '客户', unit: '家', read: (id) => readRecord('customers', id), routeId: (hash) => pageParams('customers', hash).record,
    head: (sort) => RecordKit.partyHead(sort, '客户'), cells: RecordKit.PartyCells, panel: (props) => <RecordPanel entity="customers" {...props} />, bulk: customerBulk },
  products: { noun: '产品', unit: '款', read: (id) => readRecord('products', id), routeId: (hash) => pageParams('products', hash).record,
    head: productHead, cells: ProductCells, panel: (props) => <RecordPanel entity="products" {...props} />, bulk: productBulk },
};

type Props<K extends ListKind> = Omit<BusinessRecordProps<RecordRowOf[K]>, 'rows' | 'edit'> & {
  kind: K;
  lists: KindRows;
  edit: (editor: RecordEditor) => void;
};

/** 订单、客户、产品的列表：行和编辑窗按种类对上 */
export default function KindRecords<K extends ListKind>({ kind, lists, edit, ...rest }: Props<K>) {
  function useFamily(rows: RecordRowOf[K][], sorted: RecordRowOf[K][]) {
    return useRecordFamily(kind, rows, sorted);
  }
  return (
    <RecordKit.BusinessRecords {...rest} entity={kind} definition={definitions[kind]} dialogs={dialogs} rows={rowsOf[kind](lists)}
      edit={(value) => edit(editorOf[kind](value))}
      useFamily={useFamily} useLifecycle={lifecycleParts.useRecordLifecycle}
    />
  );
}
