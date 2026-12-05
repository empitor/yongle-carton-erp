import type { ArrivalDaily, DeliveryDaily, FlowDocView } from '../shared/index.js';
import { flowLists, flowStatusText } from '../shared/index.js';
import { today } from '../../core/shared/index';

/**
 * 到货、送货列表在前端的部分：状态叫法、逾期、单号和第一行怎么显示、往来单位下拉。只算数据，不引 React、不发请求。
 * 筛选、排序、哪些还要处理、列表里的日期是前后端共用的一份（modules/flow/shared/flow-list.ts 的 flowLists）：
 * 待处理、全部两档的台账记录（/flow/daily）在前端按它筛；“已归档”这一档由服务端按它筛、分页（/flow?rules=warehouse）。
 */

export type WarehouseKind = Parameters<typeof flowLists.warehouseRows>[0];
export type WarehouseScope = Parameters<typeof flowLists.warehouseRows>[2]['scope'];
/** 列表规则要看的那些字段（台账记录和已归档的单据都能交进来） */
type ListRow = Parameters<typeof flowLists.needsWork>[1];
/** 台账（/flow/daily）的一条到货、送货记录 */
export type WarehouseRecord = ArrivalDaily | DeliveryDaily;
/** 列表的一行：台账的记录，或“已归档”这一档读到的单据（/flow） */
export type WarehouseRow = WarehouseRecord | FlowDocView<WarehouseKind>;

/** 已归档这一档的行是单据本身（/flow 读到的），不是台账记录：没有台账记录的 pending 标记 */
export const isFlowDoc = (r: WarehouseRow): r is FlowDocView<WarehouseKind> => !('pending' in r);
/** “已归档”这一档：/flow 读到的单据里这一种的 */
export const isWarehouseDoc =
  (kind: WarehouseKind) =>
  (r: FlowDocView): r is FlowDocView<WarehouseKind> =>
    r.kind === kind;

/** 到货、送货记录的状态叫法：全站同一个 flowStatusText（modules/flow/shared/physical-flow.ts）。 */
export const statusOf = (kind: WarehouseKind, r: ListRow) => flowStatusText({ ...r, kind });
/** 记录对应的单据编号：到货记录带 flowId，送货记录的编号就是单据编号 */
export const docIdOf = (r: ListRow) => Number(r.flowId ?? r.id);
/** 待送货、待入库过了计划日还没办（到货单没有计划日，待到货的逾期看订货单）。 */
export const warehouseOverdue = (r: ListRow) => !!r.pending && !!r.plannedDate && r.plannedDate < today();

/** 记录挂的采购单号（到货）或订单号（送货），去重。到货行没关联采购单时采购单号是空的，不列（列表写“—”）。 */
export const lineRefs = (kind: WarehouseKind, r: ListRow) => [
  ...new Set(
    r.lines
      .map((l) => (kind === 'arrival' ? l.purchaseNumber : l.orderNumber))
      .filter((n): n is string => !!n),
  ),
];
/** 第一行的内容：名称、数量、单位（到货是纸板，送货是产品） */
export function firstLine(r: ListRow) {
  const l = r.lines.at(0);
  return l && { name: l.item?.name || l.productName, quantity: l.quantity, unit: l.item?.unit || l.unit };
}

/** “筛选”里往来单位的下拉：按名字排好，同一家只出现一次 */
export const partyChoices = (rows: readonly ListRow[]) =>
  [
    ...new Map(rows.filter((r) => flowLists.partyOf(r)).map((r) => [flowLists.partyKey(r), flowLists.partyOf(r)] as const)),
  ].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN'));
