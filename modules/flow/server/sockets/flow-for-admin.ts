/**
 * 插座 flowForAdmin：单据流转交给数据管理服务端的（数据管理里给助手的 records.* 查记录、改记录用）：
 * 单据的读法和保存、到货记录，按状态筛单据的两个比法（和列表的状态筛选同一份）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { Actor, Store } from '../../../core/server/index.js';
import type { ArrivalRecord, FlowDocView, FlowKind, flowStatusText } from '../../shared/index.js';

export type FlowForAdmin = {
  /**
   * 和单据页同一份：list 按种类读单据（includeArchived 含归档的，ids 只读这几张），arrivalRecords 是到货记录
   * （raw 是到货记录的查询，scope.flowIds 只组装这几张到货单），save 保存一张（id 不给是新建，生产任务保存即下达）
   */
  documents: (store: Store) => {
    list: <K extends FlowKind = FlowKind>(kind?: K, includeArchived?: boolean, workbenchDate?: string, ids?: readonly number[]) => FlowDocView<K>[];
    arrivalRecords: (raw?: unknown, scope?: { flowIds?: readonly number[] }) => ArrivalRecord<unknown>[];
    save: <K extends FlowKind>(kind: K, raw: unknown, who: Actor | null | undefined, id?: number) => FlowDocView<K>;
  };
  /** 单据按界面叫法筛状态（和列表的状态筛选同一个比法）；没给状态都算对上 */
  matchesFlowStatus: (row: Omit<Parameters<typeof flowStatusText>[0], 'kind'>, kind: FlowKind, status: string) => boolean;
  /** 人说的旧叫法（已确认收货、已冲销这类）按存的状态认；不是这些旧叫法是 undefined */
  matchesFlowSaying: (row: { status?: string; replacedBy?: unknown }, kind: FlowKind, word: string) => boolean | undefined;
};
