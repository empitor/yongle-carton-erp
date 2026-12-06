/**
 * 插座 flowServerForOverview：单据流转交给业务总览服务端的：记录详情、关联业务、工作台读单据，仓库日报的到货和送货记录、
 * 待办条数、当天要做的生产任务。共用层已有 flowForOverview（modules/flow/shared/），所以这里带 Server。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { Store } from '../../../core/server/index.js';
import type { ArrivalDaily, DeliveryDaily, FlowDocView, FlowKind } from '../../shared/index.js';

/** 日报按哪几张单据组装：flowIds 只组装这几张，includeArchived 含归档的 */
type DailySelection = { flowIds?: readonly number[]; includeArchived?: boolean };

export type FlowServerForOverview = {
  /** 单据的读法（和单据页同一份） */
  documents: (store: Store) => {
    /** 按编号读一张；kind 给了必须是这种；没有报 404 */
    get: <K extends FlowKind = FlowKind>(id: number, kind?: K) => FlowDocView<K>;
    /** 按种类读单据：includeArchived 含归档的，workbenchDate 按工作台那天，ids 只读这几张 */
    list: <K extends FlowKind = FlowKind>(
      kind?: K, includeArchived?: boolean, workbenchDate?: string, ids?: readonly number[],
    ) => FlowDocView<K>[];
    /** 还是草稿的单据编号；kind 给了只看这种 */
    draftIds: (kind?: FlowKind) => number[];
    /** 没归档、没做完的生产任务有几张（active），其中计划在 date 这天的有几张（planned） */
    openTaskCounts: (date: string) => { active: number; planned: number };
  };
  /** 仓库日报的读法 */
  daily: (store: Store) => {
    /** 到货、送货记录；workbenchDate 给了按工作台那天 */
    records: {
      (kind: 'arrival', workbenchDate?: string, selection?: DailySelection): ArrivalDaily[];
      (kind: 'delivery', workbenchDate?: string, selection?: DailySelection): DeliveryDaily[];
    };
    /** 还没核对的（待入库、待送货）有几张，不分日期、不含已归档的 */
    pendingCount: (kind: 'arrival' | 'delivery') => number;
    /** 今日页的生产任务：挂在这几张订单上的和计划在这天的；不含已归档的 */
    tasksFor: (date: string, orderIds: readonly number[]) => FlowDocView<'task'>[];
  };
};
