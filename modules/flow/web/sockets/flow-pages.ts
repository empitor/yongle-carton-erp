import type { FlowKind, PlanPreset } from '../../shared/index.js';
import type { PurchaseView } from '../../../operations/shared/index.js';
import type { UiComponent } from '../../../core/web/index';

/** 单据页（嵌在别的页面、只开窗口时也用它）；launch 是地址带来的要打开什么 */
export type FlowPageProps = {
  mode: FlowKind;
  recycle?: boolean;
  /** 嵌在别的页面里：不显示页头 */
  embedded?: boolean;
  dialogOnly?: boolean;
  launch?: {
    order?: string;
    product?: string;
    stock?: string;
    doc?: string;
    plannedDate?: string;
    /** 和 doc 一起：打开编辑窗 */
    edit?: string;
    /** 和 doc 一起：核对入库 / 不导出直接出库 */
    review?: string;
    lines?: string;
    /** 完工：带着这张任务打开登记完工窗口 */
    task?: string;
    /** 和 doc 一起：送货单直接打开导出窗 */
    export?: string;
  };
  onClose?: () => void;
};
/** 采购单的到货记录：挂在这张采购单上的到货单，只看某一行时给 lineId */
export type ReceiptHistoryProps = {
  receipts: readonly PurchaseView['receipts'][number][];
  lineId?: number;
  onCorrect?: (id: number) => void;
};
/** 窗口办完：关窗、给人看一句 */
type Done = { close: () => void; done: (message: string) => void };
/** 完工单的批次备注：单据编号、版本、经办人、备注，标题上的单号和日期 */
export type CompletionInfoProps = Done & {
  id: number;
  version: number;
  handler: string;
  notes: string;
  number?: string;
  date?: string;
};

/** 装配和业务总览按需加载的单据页，和装配填进插槽的单据窗口 */
export type FlowPages = {
  FlowPage: UiComponent<FlowPageProps>;
  /** 仓储页的到货、送货 */
  WarehouseDocuments: UiComponent<{ kind: 'arrival' | 'delivery' }>;
  /** 安排送货：按库存品或订单，可发货里勾好的带着 preset */
  DeliveryPlan: UiComponent<{ stockIds?: number[]; orderIds?: number[]; preset?: PlanPreset } & Done>;
  /** 安排生产：按订单或产品 */
  TaskPlan: UiComponent<{ orderIds?: number[]; products?: { id: number; name: string }[] } & Done>;
  /** 登记到货：按订货单或采购单 */
  BatchReceive: UiComponent<{ batchId?: number; purchaseId?: number } & Done>;
  /** 更正到货单 */
  ArrivalCorrection: UiComponent<{ id: number } & Done>;
  /** 完工单的批次备注 */
  CompletionInfoDialog: UiComponent<CompletionInfoProps>;
  ReceiptHistory: UiComponent<ReceiptHistoryProps>;
};
