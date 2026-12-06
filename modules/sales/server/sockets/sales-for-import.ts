/**
 * 插座 salesForImport：客户产品订单交给识别导入服务端的：读客户、产品和导入出来的订单（助手里的订单导入命令也按它读），
 * 正式导入的保存入口，和建客户、产品前的查重（人工新建、识别导入、助手同一套）；导入订单前找可能重复的订单、
 * 按客户订单号和历史客户名找，删除导入记录时读订单号。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { SQLOutputValue } from 'node:sqlite';
import type { Actor, DeletionGraph, Store } from '../../../core/server/index.js';
import type { Customer, Order, Product, SpecFields, TrackedOrder } from '../../shared/index.js';
import type { Saved } from './saved-records.js';

/** 查重查到的一条：编号、名字、归没归档 */
export type DuplicateRecord = { id: number; name: string; archived: boolean };
/** 产品查重要用的资料：名称、料号、所属客户（只在同一个客户里查，两边都空算同一组），以及尺寸和材质 */
export type ProductLike = Omit<SpecFields, 'specification'> & {
  name: string;
  customerId?: number | null;
  customerProductCode?: string | null;
};
/** 查重查到的一个产品 */
export type ProductRecord = DuplicateRecord & Omit<ProductLike, 'name'>;
export type ProductDuplicates = {
  /** 客户料号相同：一律不建 */
  sameCode: ProductRecord[];
  /** 名称相同、尺寸材质也相同：不建，选已有的或先恢复 */
  sameProduct: ProductRecord[];
  /** 名称相同、尺寸或材质不同：确认是另一个产品才建 */
  sameName: ProductRecord[];
};

export type SalesForImport = {
  /**
   * 可能重复的订单（含归档）：同一客户（已有的按编号，新客户按名字比）下，客户订单号相同，或下单日期和交期都相同；
   * 按订单列表的顺序
   */
  duplicateOrderCandidates: (
    store: Store,
    customer: { mode: 'existing'; id: number } | { mode: 'new'; name: string },
    keys: { externalPurchaseOrder?: string | null; orderDate?: string | null; deliveryDate?: string | null },
  ) => Order[];
  /** 客户订单号是这个的订单（不含归档） */
  ordersWithPurchaseOrder: (store: Store, number: string) => Order[];
  /** 订单上存的客户名按名字比是这个的那些客户编号（历史订单里出现过的） */
  historyCustomerIds: (store: Store, name: string) => number[];
  /** 删除计算里这张订单的单号（不在里面是 undefined） */
  orderNumberForDeletion: (graph: Pick<DeletionGraph, 'byId'>, id: SQLOutputValue) => SQLOutputValue | undefined;
  /** 按业务库读客户、产品、订单，和客户产品订单页面同一份读法；includeArchived 不给是不含归档的，ids 给了只读这几个产品 */
  records: (store: Store) => {
    products: (includeArchived?: boolean, ids?: readonly number[]) => Product[];
    customer: (id: number, includeArchived?: boolean) => Customer | undefined;
    order: (id: number, includeArchived?: boolean) => Order | undefined;
  };
  /** 一张订单带上送货和备料进度（和订单页同一份）；没有这张是 undefined */
  trackedOrder: (store: Store, id: number, includeArchived?: boolean) => TrackedOrder | undefined;
  /**
   * 客户、产品、订单的唯一保存入口，来源记成正式导入：只能新建，要业务编辑和执行导入两样权限，要在导入的事务里调；
   * 输入由保存入口自己核对（产品照样查重）
   */
  saveBusinessRecord: <E extends keyof Saved>(
    store: Store,
    command: { entity: E; action: 'create'; input: unknown },
    context: { source: 'formal-import'; actor: Actor },
  ) => Saved[E];
  /** 名字查重键相同的已有客户（全角半角、大小写、空白、分隔符号都不算区别，含归档），最多 50 个 */
  duplicateCustomers: (store: Store, name: string) => DuplicateRecord[];
  /**
   * 新建或改产品查重：客户料号相同、同名同尺寸材质的直接拦（409）；同名不同尺寸材质的，confirmed（人确认过“是另一个产品”）
   * 才放行，否则拦下列出已有的同名产品。放行时交回查到的三组；exceptId 是改的那个自己
   */
  assertNewProductAllowed: (store: Store, input: ProductLike, confirmed: boolean, exceptId?: number) => ProductDuplicates;
  /** 同一批计划新建的几个不同产品（key 不同）之间按同一查重规则核对，撞上的报哪两行（409） */
  assertPlannedProductsUnique: (items: readonly { key: string; line: number; input: ProductLike }[]) => void;
  /** 给人看的一份产品：名称（规格，料号，已归档） */
  describeProduct: (p: ProductRecord | (ProductLike & { archived?: boolean })) => string;
};
