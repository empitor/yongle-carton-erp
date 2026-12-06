// 只管：一种记录交给数据管理的“记录适配”的形状——记录的主人（各业务模块）按它交出这种记录在数据管理页（读、搜、存、只改说明、
// 核对撤销取消、归档）和助手 records.*（筛、改状态、补全、汇总）里怎么办，用的一方（数据管理）按种类放进表里跑通用的读、筛、存、汇总。
// 和 card.ts 一样只有形状（另有汇总时几家都用的 countBy）：记录长什么样、往来单位怎么分由类型参数定，各模块的插座填上本模块的；
// 收一条记录的成员写成方法，表里每种记录只拿到自己读出来的。
import type { z } from 'zod';
import type { ArchiveResult } from '../../shared/index.js';
import type { Actor } from '../http/actor.js';
import type { Store } from '../storage/db.js';

/** 目录里的一条：编号和单号或名称 */
export type IndexEntry = { id: number; label: string };
/** 保存一条是谁办的、从哪来（数据管理窗口，或人确认过的助手卡片）、产品是不是按“是另一个产品”提交的 */
export type ManagedSave = { actor: Actor; origin: 'management-ui' | 'management-assistant'; confirmDistinct?: boolean };
/** 对选中的一条办的事：编号和看到时的版本 */
type Item = { id: number; version: number };

/**
 * 数据管理页的一种记录（全站记录种类：档案、订单、采购单、库存品、四种单据）。Row 是读出来的一条，Input 是编辑窗的内容，
 * Saved 是存好的一条，Listed 是列表上另补了显示几项的一条，Parties 是名称里有关键字的各种往来单位（含归档的）的编号，
 * Done 是只改说明、核对撤销取消办完交回的。
 * 不给 read、archive 的，用的一方接上删除归档按类型读、归档恢复的那一份。
 */
export type ManagedAdapter<Row, Input, Saved, Listed = Row, Parties = unknown, Done = Saved> = {
  /** 录入结构（哪些栏目收）：保存前查补丁里有没有它不收的栏目；助手 describe 照它给参数结构 */
  inputSchema: z.core.$ZodType;
  /** 按录入规则核对、整理（数据管理保存前、助手存之前同一份） */
  parse: (input: Record<string, unknown>) => Input;
  /** 读出来的一条整理成编辑窗的内容 */
  input(record: Row): Input;
  /** 按种类读记录（数据管理的列表和助手查记录同一份；给编号只读这几条） */
  read?(store: Store, includeArchived: boolean, ids?: readonly number[]): Row[];
  /** 选中的那几条（含归档的）：改之前的样子，审计记它。不给同 read */
  pick?(store: Store, ids: readonly number[]): Row[];
  /** 列表上另补显示的几项，和给的记录同样的顺序。不给不补 */
  shown?(store: Store, records: readonly Row[]): Listed[];
  /** 目录：全部记录（含归档的）的编号和单号或名称，按关键字搜、挑一页用 */
  index(store: Store): IndexEntry[];
  /** 记录上的往来单位现在的名称有关键字的编号（all 是这个种类全部记录的编号） */
  byParty?(store: Store, parties: Parties, all: readonly number[]): readonly number[];
  /** 记录上存的往来单位名有这段文字的编号（客户、供应商改名后旧名也找得到） */
  storedNames?(store: Store, q: string): readonly number[];
  /** 记录上的往来单位（of 取编号）和它们现在的名称：编辑窗的关联候选带上，下拉本地筛时认得新名称 */
  party?: { of(record: Listed): unknown; names(store: Store, ids: readonly number[]): Map<number, string> };
  /** 交给本模块自己的保存（新建时 id 不给）：input 是要存的整份，patch 是这次提交的补丁 */
  save(store: Store, how: ManagedSave, id: number | undefined, input: Record<string, unknown>, patch: Record<string, unknown>): Saved;
  /**
   * 已生效的单据只改说明：fields 是能改的说明栏目；only 看这次改的录入栏目（照原样带回的不算）是不是只有说明
   * （待核对的、不能改的说清楚报错）；save 交给说明编辑（raw 带期望版本）
   */
  info?: {
    fields: readonly string[];
    only(store: Store, id: number, edits: readonly string[]): boolean;
    save(store: Store, id: number, raw: unknown, actor: Actor): Done;
  };
  /** 改一条时补丁的意思（改价）：按改之前的记录和编辑窗内容，算出要盖到提交内容上的几项 */
  edit?(patch: Record<string, unknown>, before: Row, input: Input): Record<string, unknown>;
  /** 单据的核对、撤销、取消（reason 是命令写的原因） */
  actions?: {
    confirm(store: Store, item: Item, actor: Actor): Done;
    reverse(store: Store, item: Item, reason: string | undefined, actor: Actor): Done;
    cancel(store: Store, item: Item, reason: string | undefined, actor: Actor): Done;
  };
  /** 归档、恢复（raw 是动作和每条的期望版本） */
  archive?(store: Store, raw: unknown, actor: Actor): ArchiveResult<number>;
  /** 审计挂在哪张表上（单据的修改历史按它查）；不给就是记录种类 */
  auditEntity?: string;
  /** 改尺寸单位时怎么换算长宽高：unit 认单位（认不出是 null），convert 按原单位换算一边 */
  dimensions?: { unit(value: unknown): string | null; convert(value: number | null, from: string, to: string): number | null };
};

/** 记录在页面上的链接要用的几项 */
export type Linkable = { id: number | string; archived?: boolean; name?: string; number?: string };
/** 查记录、汇总时模块自己判断的几项：状态合不合、待办（null 用通用的）、日期范围（null 用通用的） */
export type Specific = { status: boolean; pending: boolean | null; inView: boolean | null };

/**
 * 助手查记录、改记录（records.*）的一个记录模块。Row 是一条（rows 和按编号读的一样），Filters 是筛选条件（用的一方定，
 * 各模块只看自己要的几项），Kind 是全站记录种类，Saved 是存好的一条，Link 是链接要的几项。
 */
export type RecordAdapter<Row, Filters, Kind extends string = string, Saved = unknown, Link = Linkable> = {
  /** 中文名 */
  name: string;
  /** 全站记录种类（库存品两个模块都是 stock_items，流水单列 movements） */
  record: Kind;
  /** 有专门页面的打开哪一页（助手 ui.open 按模块名打开） */
  page?: string;
  /** 这个模块的记录（archived 是含归档的；给编号只读这几条） */
  rows(store: Store, archived: boolean, only?: readonly number[]): Row[];
  /** 编号不是正整数的模块（流水）按编号读一条；没有是 undefined */
  row?(store: Store, id: string): Row | undefined;
  /** 记录在页面上的链接：直接打开那一条（已归档的也一样） */
  link(row: Link): string;
  /** 模块自己的状态、待办、日期范围判断；base 是通用的判断。不给用通用的 */
  specific?(row: Row, f: Filters, base: Specific): Specific;
  /** 模块自己另加的条件（产品只看没定客户的）；不给不加 */
  extra?(row: Row, f: Filters): boolean;
  /** 页面上的状态叫法（describe 列给模型）；没有状态筛选的模块不给 */
  statuses?: readonly string[];
  /** 按状态筛之前核对叫法：写错了说清楚能用哪几种（报错） */
  checkStatus?(status: string): void;
  /** 按筛选条件里的往来单位关联出来的记录编号（库存品按采购单或所属产品）；没给往来单位是 null */
  partyIds?(store: Store, f: Filters): Set<number> | null;
  /** records.search describe 给的关联档案怎么填 */
  dependencies?: Readonly<Record<string, string>>;
  /**
   * 能在补丁里改状态的（订单、采购单）：current 是现在的状态和版本，change 是从现在的改成这个状态的动作
   * （和页面详情的按钮同一个服务）；不是能直接改的返回 null
   */
  status?: {
    current(store: Store, id: number): { from: string; version: number } | undefined;
    change(from: string, to: string): ((store: Store, id: number, raw: unknown, actor: Actor) => unknown) | null;
  };
  /** 新建或修改一条（人确认过的助手卡片）；不给是不许直接改的模块 */
  save?(store: Store, id: number | undefined, input: Record<string, unknown>, actor: Actor, confirmDistinct?: boolean): Saved;
  /** 本机管理员改已有的一条走数据管理命令（单据：和数据管理页同一个入口） */
  managedUpdate?: true;
  /** 交给录入结构核对的样子：merged 是原记录盖上补丁和版本，按模块补全（价格、基础状态、库存种类……） */
  candidate?(merged: Record<string, unknown>, patch: Record<string, unknown>, before: Row | undefined): Record<string, unknown>;
  /** 卡片要不要标高风险（归档的另外都标） */
  highRisk?(before: Row | undefined, input: Record<string, unknown>): boolean;
  /** 保存卡片上的提醒 */
  warnings?: readonly string[];
  /** records.summarize 的统计数字；不给是条数和按状态分 */
  metrics?(rows: readonly Row[], at: { store: Store; filters: Filters; page: { offset: number; limit: number } }): unknown;
};

/** 汇总用：每个值出现几条（按第一次出现的先后） */
export const countBy = <R>(rows: readonly R[], key: (r: R) => unknown) =>
  Object.fromEntries([...new Set(rows.map(key))].map((s) => [String(s), rows.filter((r) => key(r) === s).length]));
