/**
 * 插座 salesForAdmin：客户产品订单交给数据管理服务端的记录适配——客户、产品、订单在数据管理页（读、搜、存、改价、换算尺寸）
 * 和助手 records.*（筛、改状态、补全、标高风险、汇总、按订单算用料张数）里怎么办。数据管理只按适配跑通用的读、筛、存、汇总；
 * 形状照基础 toolKit 的 ManagedAdapter、RecordAdapter 填本模块的记录，和数据管理那边（modules/admin/server/record-adapter-types.ts）
 * 对上，放进它的表时由类型核对。
 * 实现（server/admin-records.ts，server/index.ts 交出）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { z } from 'zod';
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import type { Customer, customerSchema, orderSchema, OrderView, Product, productSchema, TrackedOrder } from '../../shared/index.js';

/** 名称里有关键字的客户、供应商（含归档的） */
type Parties = { customers: Set<number>; suppliers: Set<number> };
/**
 * 数据管理保存时交来的：谁办的、从哪来。数据管理窗口来的记成 manual-ui；人确认过的助手卡片带上数据管理（执行器）现发的凭据
 * （基础的 reviewedAssistantGrant），只原样转交给保存服务核对、记成 reviewed-assistant，对不上拒绝。confirmDistinct 是产品按“是另一个产品”提交
 */
type How = { actor: Actor; confirmDistinct?: boolean } & ({ origin: 'management-ui' } | { origin: 'management-assistant'; approval: object });
/** 人确认过的助手卡片那一种：助手 records.* 的保存只收这一种 */
type Reviewed = Extract<How, { origin: 'management-assistant' }>;
/**
 * 数据管理页的一种记录：Row 是读出来的一条，Input 是编辑窗的内容，Saved 是存好的一条，Listed 是列表上另补了显示几项的一条。
 * 不给 read、archive，数据管理按删除归档按类型读、归档恢复（和页面同一份）
 */
type Managed<Row, Input, Saved, Listed = Row> = toolKit.ManagedAdapter<Row, Input, Saved, How, Listed, Parties>;

/** 查记录、汇总的筛选条件里客户产品订单看的几项 */
type Filters = { status?: string; view?: OrderView | 'all'; start?: string; end?: string; months?: number; unassigned?: boolean };
type Wide<Row, Saved> = toolKit.RecordAdapter<Row, Filters, Reviewed, 'customers' | 'products' | 'orders', Saved>;
/**
 * 助手查记录、改记录的一个记录模块：Row 是一条（带归档标记），Saved 是存好的一条。不给读法，数据管理按类型读（和数据管理页同一份）
 * 再补归档标记；都能存（只收人确认过的助手卡片，how 带执行器发的凭据，来源一律记成 reviewed-assistant）
 */
type Assistant<Row, Saved> = Omit<Wide<Row, Saved>, 'rows'> & Required<Pick<Wide<Row, Saved>, 'save'>>;
type Archived<T> = T & { archived: boolean };
/** 按订单算用料张数的参数：哪张订单、每张产出几只、各型号分开取整还是共用 */
type Allocation = { orderId: number; unitsPerSheet: number; mode: 'per-product' | 'shared' };

export type SalesForAdmin = {
  /** 记录适配：needs 是数据管理给的金额合计（算法归采购库存，values 有一个没定价合计就是 null） */
  recordAdapters: (needs: { sumMoney: (values: (string | null)[]) => string | null }) => {
    managed: {
      customers: Managed<Customer, z.output<typeof customerSchema>, Customer>;
      products: Managed<Product, z.output<typeof productSchema>, Product, Product & { ordered: boolean }>;
      orders: Managed<TrackedOrder, z.output<typeof orderSchema>, TrackedOrder>;
    };
    records: {
      customers: Assistant<Archived<Customer>, Customer>;
      products: Assistant<Archived<Product>, Product>;
      orders: Assistant<Archived<TrackedOrder>, TrackedOrder>;
    };
    /** 筛选的取值：按单号名称找最多几个字、订单的发货进度、订单列表的范围 */
    filters: { searchMax: number; shippingProgresses: readonly TrackedOrder['shippingProgress'][]; orderViews: readonly OrderView[] };
    /** records.summarize 的 allocation：参数结构和按订单明细算各型号独立取整、共用最少要几张 */
    allocation: { schema: z.ZodType<Allocation>; allocate(store: Store, allocation: Allocation): unknown };
  };
};
