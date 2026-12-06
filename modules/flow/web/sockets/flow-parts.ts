import type { FlowApi, FlowPreview } from '../../shared/index.js';
import type { OperationsApi, OrderBatchView } from '../../../operations/shared/index.js';
import type { DimensionUnit } from '../../../sales/shared/index.js';
import type { UiComponent } from '../../../core/web/index';
import type { CorrectableKind } from './shared-documents';

/** 编辑窗里到货单一行的纸板：名称、单位、规格、尺寸和尺寸单位、材质、楞型、纸板备注 */
type ArrivalEditItem = {
  name: string;
  unit: string;
  specification: string;
  material: string;
  flute: string;
  length: number | null;
  width: number | null;
  height: number | null;
  dimensionUnit: DimensionUnit | null;
  notes: string;
};
/** 编辑窗里到货单的一行：库存品、采购明细可能还没选；数量、单价是正在填的文字；合格、不合格、入库空着按默认算 */
export type ArrivalEditLine = {
  stockId: number | null;
  purchaseLineId: number | null;
  item: ArrivalEditItem;
  quantity: string;
  acceptedQuantity?: string | null;
  rejectedQuantity?: string | null;
  stockedQuantity?: string | null;
  statedQuantity?: string | null;
  statedArea: string | null;
  unitPrice: string | null;
  priceBasis: string | null;
  differenceReason: string;
};
/**
 * 编辑窗里的到货单（ArrivalForm 改它）：已有到货单的副本，或新登记的空白单（没有编号、版本，供应商还没选）。
 * AI 识别的送货单带着原件（sourceId），挂哪份订货单（orderBatchId）或“不挂采购单”（withoutPurchase，只在核对窗里用、不存进单据）。
 */
export type ArrivalEditing = {
  kind: 'arrival';
  id?: number;
  version?: number;
  sourceId: string | null;
  supplierId: number | null;
  orderBatchId?: number;
  withoutPurchase?: boolean;
  reference: string;
  date: string;
  actualTime?: string | null;
  notes: string;
  lines: ArrivalEditLine[];
};
/** 到货单表单要对照的档案：供应商、库存品；AI 识别的送货单另带还没到齐的订货单（batches） */
export type ArrivalFormData = {
  items: OperationsApi['GET /warehouse/items']['response'];
  suppliers: OperationsApi['GET /suppliers']['response'];
  batches?: OrderBatchView[];
};
/** 更正办完服务端回的：替代单和给人看的一句（summary） */
export type CorrectionResult = FlowApi['POST /flow/:id/correct']['response'];
/** 单据上能改的说明（这种单据没有的项当空）：文字项清空存空串，时间清空存 null */
export type InfoValues = Partial<Record<'notes' | 'address' | 'contact' | 'phone' | 'operator' | 'actualTime', string | null>>;

/** 识别导入（到货单）、数据管理嵌的单据窗口 */
export type FlowParts = {
  /** 到货单的编辑表单（识别导入的到货单和单据页同一套） */
  FlowEditor: UiComponent<{
    kind: 'arrival';
    value: ArrivalEditing;
    change: (patch: Partial<ArrivalEditing>) => void;
    data: ArrivalFormData;
  }>;
  /** 到货单的核对入库窗；data 是对照的档案（显示名称用），只给读了的那几份 */
  FlowReviewDialog: UiComponent<{
    kind: 'arrival';
    preview: FlowPreview;
    data: Partial<Pick<ArrivalFormData, 'items' | 'suppliers'>>;
    ready: boolean;
    busy: boolean;
    error: string;
    close: () => void;
    confirm: () => void;
  }>;
  /** 更正已生效的到货、送货、完工单（改数量只有这一条路）：打开时按 id 读最新的 */
  CorrectionDialog: UiComponent<{
    id: number;
    kind: CorrectableKind;
    close: () => void;
    done: (result: CorrectionResult) => void;
  }>;
  /** 已生效单据只改说明的“编辑”窗 */
  DocumentInfoDialog: UiComponent<{
    doc: InfoValues & { id: number; kind: CorrectableKind; number: string; version: number; date: string };
    close: () => void;
    saved: (result: { number: string; changed: boolean }) => void;
  }>;
};
