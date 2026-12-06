/**
 * 插座 operationsForAdmin：采购库存交给数据管理服务端的——供应商、采购单、库存品和流水的记录适配：数据管理页怎么读、搜、存、
 * 换算尺寸，助手 records.* 怎么筛、改采购单状态、补全、汇总（流水补上产品、客户、供应商编号）；形状照基础 toolKit 的 ManagedAdapter、
 * RecordAdapter 填本模块的记录，和数据管理那边（modules/admin/server/record-adapter-types.ts）对上，放进它的表时由类型核对。另交数据管理接给别家适配的几样：
 * 金额合计（客户产品订单的订单汇总要）、供应商名、订货单号、采购明细（单据流转给单据补名称要）。
 * 实现（server/admin-records.ts，server/index.ts 交出）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { z } from 'zod';
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import type {
  MovementView, operationsSharedForAdmin, PurchaseView, purchaseBusinessStatuses, purchaseDisplay, purchaseSchema, stockItemSchema,
  StockItemView, stockKind, SupplierView, supplierSchema,
} from '../../shared/index.js';
import type { PurchaseLines, SupplierNames } from './shared-reads.js';

/** 名称里有关键字的客户、供应商（含归档的） */
type Parties = { customers: Set<number>; suppliers: Set<number> };
/** 库存品是原材料还是成品 */
type Kind = (typeof stockKind.values)[number];
/** 数据管理保存时交来的：本模块只看谁办的 */
type How = { actor: Actor };

/**
 * 数据管理页的一种记录：Row 是读出来的一条（存好的也交回这个样子），Input 是编辑窗的内容，Listed 是列表上另补了显示几项的一条。
 * 不给 read、archive，数据管理按删除归档按类型读、归档恢复（和页面同一份）
 */
type Managed<Row, Input, Listed = Row> = toolKit.ManagedAdapter<Row, Input, Row, How, Listed, Parties>;

/** 查记录、汇总的筛选条件里采购库存看的几项 */
type Filters = {
  status?: string; q?: string; kind?: Kind; stockId?: number; productId?: number; customerId?: number; supplierId?: number;
};
/** 流水补上的产品（库存品所属的）、客户（订单的或送货单的）、供应商（采购明细的或到货单的）编号 */
type MovementRow = MovementView & { productId: number | null | undefined; customerId: number | undefined; supplierId: number | undefined };
/** 助手查记录、改记录的一个记录模块：Row 是一条；库存品另带是原材料还是成品 */
type Assistant<Row> = toolKit.RecordAdapter<Row, Filters, How, 'suppliers' | 'purchases' | 'stock_items' | 'movements'> & { stockKind?: Kind };
type Archived<T> = T & { archived: boolean };
/** 供应商、采购单：不给读法，数据管理按类型读（和数据管理页同一份）再补归档标记 */
type Business<Row> = Omit<Assistant<Row>, 'rows'>;

export type OperationsForAdmin = {
  /** 记录适配：needs 是数据管理给的——流水来源单据上的客户（送货单）、供应商（到货单），按单据编号 */
  recordAdapters: (needs: {
    documentParties: (store: Store, ids: readonly number[]) => Map<number, { customerId?: number; supplierId?: number }>;
  }) => {
    managed: {
      suppliers: Managed<SupplierView, z.output<typeof supplierSchema>>;
      purchases: Managed<PurchaseView, z.output<typeof purchaseSchema>>;
      stock_items: Managed<StockItemView, z.output<typeof stockItemSchema>, StockItemView & { usage: 'moved' | 'referenced' | null }>;
    };
    records: {
      suppliers: Business<Archived<SupplierView>>;
      purchases: Business<Archived<PurchaseView>>;
      raw_inventory: Assistant<StockItemView>;
      finished_inventory: Assistant<StockItemView>;
      movements: Assistant<MovementRow>;
    };
    /** 筛选的取值：采购业务状态、到货进度、库存品种类、流水方向 */
    filters: {
      businessStatuses: typeof purchaseBusinessStatuses;
      arrivalProgresses: typeof purchaseDisplay.arrivalProgresses;
      stockKinds: typeof stockKind.values;
      movementDirections: (typeof operationsSharedForAdmin)['movementDirections'];
    };
  };
  /** 金额合计（精确到分以下的金额文字相加）；有一个没定价合计就是 null */
  sumMoney: (values: (string | null)[]) => string | null;
  /** 供应商名称（形状见 shared-reads.ts，下同） */
  supplierNames: SupplierNames;
  /** 采购明细 */
  purchaseLines: PurchaseLines;
  /** 订货单号：订货单编号 → 单号（含归档的）；编号给空列表回空的 */
  batchNumbers: (store: Store, ids: readonly number[]) => Map<number, string>;
};
