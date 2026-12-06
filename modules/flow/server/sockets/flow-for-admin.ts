/**
 * 插座 flowForAdmin：单据流转交给数据管理服务端的——到货、生产任务、完工、送货四种单据的记录适配：数据管理页怎么读（补上关联的名称）、
 * 搜、存、只改说明、核对撤销取消、归档，助手 records.* 怎么筛（状态叫法）、读到货记录、补关联客户；形状照基础 toolKit 的
 * ManagedAdapter、RecordAdapter 填本模块的单据，和数据管理那边（modules/admin/server/record-adapter-types.ts）对上，放进它的表时由类型核对。另交数据管理接给采购库存流水适配的
 * 来源单据上的客户、供应商，和全站记录种类、中文名（数据管理交给助手的记录上下文、修改历史、页面记录对照用）。
 * 实现（server/admin-records.ts，server/index.ts 交出）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import type { ArrivalRecord, flowInput, FlowDocView, FlowKind, recordKinds, recordNames } from '../../shared/index.js';

/** 名称里有关键字的客户、供应商（含归档的） */
type Parties = { customers: Set<number>; suppliers: Set<number> };
/** 数据管理保存时交来的：本模块只看谁办的 */
type How = { actor: Actor };

/**
 * 单据上补的名称：产品名（生产任务、完工）、客户名（送货）、供应商名、订货单号和原件文件名（到货）；
 * 到货单另补明细挂的采购明细在哪几张采购单上（purchaseIds），编辑窗按它补读当前选着的采购明细
 */
export type DocumentNames = {
  productName?: string; customerName?: string; supplierName?: string; orderBatchNumber?: string; sourceFileName?: string;
  purchaseIds?: number[];
};
/** 补好名称的单据 */
type Named<K extends FlowKind> = FlowDocView<K> & DocumentNames;

/** 单据办完交回的（只改说明的另带这次有没有改动） */
type Done = FlowDocView & { changed?: boolean };
type WideManaged<K extends FlowKind> = toolKit.ManagedAdapter<Named<K>, ReturnType<typeof flowInput<K>>, FlowDocView<K>, How, Named<K>, Parties, Done>;
/**
 * 数据管理页的一种单据：读出来的补上关联的名称（选中的是单据本身）。读、选中、只改说明（生产任务没有说明栏目）、核对撤销取消、
 * 归档恢复、审计表（flow_<种类>）都由单据流转给
 */
export type Managed<K extends FlowKind> = WideManaged<K> &
  Required<Pick<WideManaged<K>, 'read' | 'pick' | 'info' | 'actions' | 'archive' | 'auditEntity'>>;

/** 助手给模块的单据：补好名称，另带关联的客户（送货单的、挂的订单的） */
type DocumentRow<K extends FlowKind> = Named<K> & { customerIds: (number | undefined)[] };
/** 到货记录给助手看的一条：编号是到货单编号，另带到货记录编号；已归档的到货单不在到货记录里，按单据读 */
type ArrivalRow = (Omit<ArrivalRecord<unknown>, 'id'> & { id: number; receiptRecordId: string; kind: 'arrival'; archived: boolean }) | DocumentRow<'arrival'>;
type WideAssistant<Row> = toolKit.RecordAdapter<Row, { status?: string }, How, FlowKind, FlowDocView>;
/**
 * 助手查记录、改记录的一个记录模块：Row 是一条。都有页面、按界面叫法和人说的旧叫法筛状态、能存（新的完工单只走登记完工）、
 * 本机管理员改已有的走数据管理命令、保存卡片上提醒什么时候动库存
 */
type Assistant<Row> = WideAssistant<Row> &
  Required<Pick<WideAssistant<Row>, 'page' | 'specific' | 'save' | 'managedUpdate' | 'warnings'>>;

export type FlowForAdmin = {
  /** 记录适配：needs 是数据管理给的——补名称用的供应商名、订货单号、采购明细（各在哪张采购单上） */
  recordAdapters: (needs: {
    supplierNames: (db: DatabaseSync, ids: readonly number[]) => Map<number, string>;
    batchNumbers: (store: Store, ids: readonly number[]) => Map<number, string>;
    purchaseLines: (db: DatabaseSync, ids: readonly number[]) => Map<number, { purchaseId: number }>;
  }) => {
    managed: { arrival: Managed<'arrival'>; task: Managed<'task'>; production: Managed<'production'>; delivery: Managed<'delivery'> };
    records: {
      arrivals: Assistant<ArrivalRow>;
      production_tasks: Assistant<DocumentRow<'task'>>;
      production_records: Assistant<DocumentRow<'production'>>;
      deliveries: Assistant<DocumentRow<'delivery'>>;
    };
  };
  /** 流水来源单据上的客户（送货单）、供应商（到货单），按单据编号（含归档的） */
  documentParties: (store: Store, ids: readonly number[]) => Map<number, { customerId?: number; supplierId?: number }>;
  /** 全站记录种类（修改历史、记录管理和删除共用，档案在前、单据在后） */
  recordKinds: typeof recordKinds;
  /** 档案和单据的中文名，按记录种类 */
  recordNames: typeof recordNames;
};
