/**
 * 形状：数据管理要各业务模块给的“记录适配”——一种记录在数据管理页（全站记录种类）、
 * 助手查记录改记录（records.* 的记录模块）里长什么样、怎么读、怎么筛、怎么存。客户产品订单、采购库存、单据流转
 * 各自在本模块写好，经插座 salesForAdmin、operationsForAdmin、flowForAdmin 的 recordAdapters 交来；数据管理只留通用的读、筛、存、
 * 汇总，按适配跑（record-adapters.ts 把三家的适配放进按种类的表，放进去时类型核对对上这里）。
 * 成员的形状是基础 toolKit 的 ManagedAdapter、RecordAdapter（和确认卡片的 RecordCardKind 同一种做法：记录的主人按它交，
 * 用的一方按种类找）；提供方的插座文件照它填本模块的记录（不能引数据管理，会成环），这里填数据管理这边的：
 * 存好的一条、按字段名读的记录、保存时交过去的（ManagedSave）、往来单位怎么分、全站记录种类和库存品种类，
 * 以及表里每种记录一定有的 read、archive。
 */
import type { Actor, toolKit } from '../../core/server/index.js';
import type { ApiJson } from '../../core/shared/index.js';
import type { RecordKind, StockKind } from '../shared/record-modules.js';

/** 一条记录至少有的：编号和版本 */
type Versioned = { id: number; version: number };
/** 按字段名读的记录（各模块字段不同，没有的字段是 undefined） */
export type Fields = Readonly<Record<string, unknown>>;
/** 存好的一条（原样交给页面、存进防重放回执）：编号，其余是 JSON */
type Saved = { readonly id: number } & { readonly [key: string]: ApiJson | undefined };
/** 名称里有关键字的客户、供应商（含归档的） */
type Parties = { customers: Set<number>; suppliers: Set<number> };
/**
 * 交给各模块保存的：谁办的、从哪来（数据管理窗口和借它的页面，或人确认过的助手卡片）。助手卡片来的带上执行器
 * （assistant/records-save.ts、managed-save.ts）现发的凭据（基础的 reviewedAssistantGrant），客户产品订单只转交给保存服务核对；
 * confirmDistinct 是产品按“是另一个产品”提交
 */
export type ManagedSave = { actor: Actor; confirmDistinct?: boolean } & (
  | { origin: 'management-ui' }
  | { origin: 'management-assistant'; approval: object }
);
/** 人确认过的助手卡片那一种（助手 records.* 的保存只交这一种） */
export type ReviewedSave = Extract<ManagedSave, { origin: 'management-assistant' }>;

export type IndexEntry = toolKit.IndexEntry;
export type Specific = toolKit.Specific;

/** 数据管理页的一种记录：Row 是读出来的一条，Input 是编辑窗的内容，Listed 是列表上另补了显示几项的一条 */
type Managed<Row, Input, Listed> = toolKit.ManagedAdapter<Row, Input, Saved, ManagedSave, Listed, Parties>;
/** 表里的一种记录：档案、订单、采购单、库存品没给 read、archive 的，由数据管理接上删除归档按类型读、归档恢复的那一份 */
export type ManagedAdapter<Row extends Versioned, Input, Listed extends Row = Row> = Managed<Row, Input, Listed> &
  Required<Pick<Managed<Row, Input, Listed>, 'read' | 'archive'>>;

/**
 * 助手查记录、改记录（records.*）的一个记录模块。Row 是这个模块的一条（rows 和按编号读的一样），
 * Filters 是筛选条件（数据管理的 records-filter.ts 定，各模块只看自己要的几项）
 */
export type RecordAdapter<Row extends Fields, Filters> = toolKit.RecordAdapter<Row, Filters, ReviewedSave, RecordKind, unknown, Row> & {
  /** 库存品模块是原材料还是成品 */
  stockKind?: StockKind;
};
