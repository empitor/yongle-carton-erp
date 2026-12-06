/**
 * 插座 salesForAdmin：客户产品订单交给数据管理服务端的（数据管理里给助手的 records.* 查记录、改记录用，
 * 记录搜索按订单上存的名字找、产品下过单没有）；读客户、产品、订单和进度，客户名、订单的客户、产品归谁（几家都有的读法，形状在 shared-reads.ts）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Actor, Store } from '../../../core/server/index.js';
import type { Order, OrderView, RecordStatusAction, TrackedOrder } from '../../shared/index.js';
import type { Saved } from './saved-records.js';
import type { CustomerNames, OrderCustomers, ProductOwners, SalesRecords, TrackOrders } from './shared-reads.js';

/** 保存哪一种、新建还是改哪条（输入由保存入口自己核对） */
type SaveCommand<E extends keyof Saved> =
  | { entity: E; action: 'create'; input: unknown }
  | { entity: E; action: 'update'; id: number; input: unknown };

export type SalesForAdmin = {
  records: SalesRecords;
  trackOrders: TrackOrders;
  customerNames: CustomerNames;
  orderCustomers: OrderCustomers;
  productOwners: ProductOwners;
  /** 订单状态动作（确认、退回、取消、恢复），和订单详情里的按钮同一个服务；raw 是期望版本、请求编号和原因 */
  changeOrderStatus: (store: Store, id: number, action: RecordStatusAction, raw: unknown, who: Actor | null | undefined) => unknown;
  /**
   * 客户、产品、订单的唯一保存入口。来源是人在确认卡片上核对过的助手（reviewed-assistant）时：operatorId 是确认的人，
   * approval 是基础给的核对凭证（reviewedAssistantGrant），对不上就拒绝；数据管理页面上人改的记成 manual-ui
   */
  saveBusinessRecord: <E extends keyof Saved>(
    store: Store,
    command: SaveCommand<E>,
    context:
      | { source: 'reviewed-assistant'; operatorId: string; actor: Actor; approval: object; superAdminMode?: boolean }
      | { source: 'manual-ui'; operatorId: string | null; actor?: Actor; superAdminMode?: boolean },
  ) => Saved[E];
  /** 改客户交给保存入口的内容：补丁里没写收货厂区的，不带厂区（保存时原样保留），写了的照写 */
  customerPatchInput: <T extends Record<string, unknown>>(merged: T, patch: object) => Omit<T, 'sites'> & { sites?: T['sites'] };
  /** 订单上存的客户名或供应方里有这段文字的订单编号（不分大小写，含归档） */
  orderIdsByStoredNames: (db: DatabaseSync, text: string) => number[];
  /** 这几个产品里下过单的 */
  orderedProductIds: (store: Store, productIds: readonly number[]) => Set<number>;
  /**
   * 改价时补丁的意思（产品参考价、订单明细单价同一条规则，和保存时的判断是一套）：clear 是精确价点名清空、分没动；
   * cents 是按分存、旧精确价作废；keep 是照提交的存。keys 是精确价、分两个字段名；exactDropped 是整条记录带回来、只少了精确价
   */
  priceEdit: (
    patch: Record<string, unknown>,
    before: Record<string, unknown> | null | undefined,
    keys: { exact: string; cents: string },
    exactDropped?: boolean,
  ) => 'clear' | 'cents' | 'keep';
  /**
   * 改产品的补丁要盖到候选记录上的价格字段：清空价格是“分”给 0、不带精确价（存成没定价），按分存是去掉旧精确价；
   * exactDropped 是候选记录里精确价被整条替换掉了
   */
  productPricePatch: (
    patch: Record<string, unknown>,
    before: { priceCents?: number; priceExact?: string } | null | undefined,
    exactDropped?: boolean,
  ) => { priceExact?: undefined; priceCents?: number };
  /** 订单的发货进度有哪几种（助手按发货进度筛订单的取值） */
  shippingProgresses: readonly TrackedOrder['shippingProgress'][];
  /** 订单列表的范围有哪几种：当前、待处理、历史（助手按范围筛订单的取值） */
  orderViews: readonly OrderView[];
  /** 订单的显示状态是不是这个（没给状态就都算），和页面订单列表同一份判断 */
  orderStatusMatches: (order: Pick<TrackedOrder, 'status' | 'shippingProgress'>, status: string | undefined) => boolean;
  /** 订单在不在这个范围里（范围、下单日期起止、历史里是否留着没办完的），和页面订单列表同一份判断 */
  orderInRange: (
    order: Pick<Order, 'orderDate' | 'status'>,
    range: { view?: OrderView; start?: string; end?: string; retainPending?: boolean },
  ) => boolean;
};
