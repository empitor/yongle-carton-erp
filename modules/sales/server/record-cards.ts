// 只管：确认卡片上客户、产品、订单怎么写（插座 salesForAssistant 的 cards）：读一条（和助手查记录读到的同一个样子，带归档标记）、
// 标题（产品带所属客户，订单带客户）、新建订单的标题、版本号、人能改的字段。助手的卡片内核按 kind 找到它们来写卡片。
import type { Store, toolKit } from '../../core/server/index.js';
import { customerSchema, nameWithCustomer, orderSchema, productSchema, salesDeletion } from '../shared/index.js';
import { customerSiteInputSchema } from '../shared/domain.js';
import { salesReads } from './read-lookups.js';
import { sales } from './records.js';
import { trackOrders } from './tracked-orders.js';

type Row = Record<string, unknown>;
type CardKind = toolKit.RecordCardKind;

const { salesRecordNames: names } = salesDeletion;
const inParens = (v: unknown) => (v ? '（' + v + '）' : '');
const partyOf = (row: Row) => row.customerName || row.supplierName || '';
const customerText = (row: Row) => (typeof row.customerName === 'string' ? row.customerName : undefined);
/** 人能改的字段：参数结构的字段，明细（订单的 lines、客户的厂区）另列 */
const editable = (top: object, lines: object[]) => ({ top: Object.keys(top), lines: lines.flatMap((s) => Object.keys(s)) });
/** 读出来带上归档标记（和助手查记录读到的同一个样子） */
const withArchived = (store: Store, table: 'customers' | 'products' | 'orders', row: Row | undefined) =>
  row && { ...row, archived: store.archived(table, Number(row.id)) };

const customerCard: CardKind = {
  kind: 'customers',
  read: (ctx, id) => withArchived(ctx.store, 'customers', sales(ctx.store).customers(true, [id])[0]),
  title: (row) => names.customers + ' ' + (row.name || row.number || row.id),
  versions: (store) => salesReads.namedVersions(store, 'customers'),
  editable: editable(customerSchema.shape, [customerSiteInputSchema.shape]),
};

const productCard: CardKind = {
  kind: 'products',
  read: (ctx, id) => withArchived(ctx.store, 'products', sales(ctx.store).products(true, [id])[0]),
  title: (row) => names.products + ' ' + nameWithCustomer(String(row.name || row.id), customerText(row)),
  versions: (store) => salesReads.namedVersions(store, 'products'),
  editable: editable(productSchema.shape, []),
};

/** 订单：有客户和明细的方案按它认（在单据、采购单后面认）；读出来带送货、订料进度；新建的写客户不写单号 */
const orderCard: CardKind = {
  kind: 'orders',
  owns: (row) => row.customerId != null && Array.isArray(row.lines),
  read: (ctx, id) => withArchived(ctx.store, 'orders', trackOrders(ctx.store, sales(ctx.store).ordersByIds([id], true))[0]),
  title: (row) => names.orders + ' ' + row.number + inParens(partyOf(row)),
  fresh: (_ctx, row) => names.orders + inParens(partyOf(row)),
  versions: (store) => salesReads.numberedVersions(store),
  editable: editable(orderSchema.shape, [orderSchema.shape.lines.element.shape]),
};

export const salesCards: readonly CardKind[] = [customerCard, productCard, orderCard];
