import type { DimensionUnit } from '../../shared/index.js';
import type { CellProps, UiComponent } from '../../../core/web/index';

/** 客户、供应商档案里的联系方式几项 */
export type Contact = { contact: string; phone: string; address: string; notes: string };
/** 列表里的一行：产品带它附属于谁，成品库存品带种类和对应的产品；别的记录只用编号 */
export type FamilyRow = { id: number; parentProductId?: number | null; kind?: string; productId?: number | null };
/** 产品名下面那行小字要的几项（订单明细、导入核对的明细都有，可能空着） */
export type LineExtra = {
  specification?: string | null;
  customerProductCode?: string | null;
  notes?: string | null;
  deliveryDate?: string | null;
  taxRate?: number | null;
  taxMode?: string | null;
  taxText?: string | null;
};

/** 单据流转、采购库存、识别导入嵌的订单、客户、产品小件 */
export type SalesParts = {
  /** 尺寸单位下拉：原单位没确认又已经有数字时，先用确认窗问一句再认作所选单位 */
  DimensionUnitSelect: UiComponent<{
    unit: unknown;
    hasValues: boolean;
    disabled?: boolean;
    onChange: (unit: DimensionUnit | null) => void;
    label?: string;
  }>;
  /** 详情里的“联系方式”（客户、供应商同一份） */
  ContactSection: UiComponent<{ row: Contact }>;
  /** 编辑窗里的“怎么联系”和备注（客户、供应商同一份）；noun 是地址、备注读屏名的前缀 */
  ContactFields: UiComponent<{ noun: string; form: Contact; change: (key: keyof Contact, v: string) => void }>;
  /** 档案编辑窗的底栏：取消和保存（保存提交 formId 那张表单）；note 是左边那句必填说明 */
  ArchiveFooter: UiComponent<{ formId: string; saving: boolean; close: () => void; label: string; note?: string }>;
  /** 产品的唛头；readOnly 只看不改 */
  ProductMarks: UiComponent<{ productId: number; readOnly?: boolean }>;
  /** 产品、成品库存按附属关系排：排好的行，名称前的连接线和后面的“附属于 …” */
  useRecordFamily<T extends FamilyRow>(
    entity: string,
    rows: readonly T[],
    sortedBase: readonly T[],
  ): Pick<CellProps<T>['cell'], 'leading' | 'trailing'> & { sortedRows: T[] };
  /** 订单明细在详情、编辑窗、导出、导入核对里的叫法 */
  ORDER_LINES_TITLE: string;
  /** 一行明细的金额：按精确单价算；算不出来写“—” */
  orderLineAmount(line: { quantity: number | string; unitPriceExact?: string | null; unitPriceCents?: number }): string;
  /** 产品名下面那行小字的几段（规格、料号、备注、交期、税） */
  orderLineExtra(line: LineExtra): string[];
  /**
   * 含税口径下拉（固定含税、未税、未明确三项）：blank 是空着那一项的叫法，不给就没有空着这一项；
   * 原来写的是别的说法照原样列一项“原来写的……（请改选）”，不猜着归并
   */
  TaxModeSelect: UiComponent<{ value: string; onChange: (value: string) => void; label: string; blank?: string; disabled?: boolean }>;
};
