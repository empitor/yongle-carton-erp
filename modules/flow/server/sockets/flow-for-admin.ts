/**
 * 插座 flowForAdmin：单据流转交给数据管理服务端的（数据管理里给助手的 records.* 查记录、改记录用）：
 * 单据的读法和保存、到货记录、核对撤销取消（数据管理命令），单据归档、只改说明，按状态筛单据的两个比法（和列表的状态筛选同一份）；
 * 记录搜索要的单据版本号、按往来单位名和引用的记录找单据、原件文件名。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { Actor, Store } from '../../../core/server/index.js';
import type { ArchiveResult } from '../../../core/shared/index.js';
import type { ArrivalRecord, FlowDocView, FlowKind, FlowPreview, flowStatusText } from '../../shared/index.js';
import type { ReferencingDocuments } from './referencing-documents.js';

export type FlowForAdmin = {
  /** 单据的版本号、单号（含归档的），按编号排；不给种类是全部 */
  documentVersions: (store: Store, kind?: FlowKind) => { id: number; version: number; number: string; archived: number }[];
  /** 引用了这些客户、供应商的单据编号（形状见 referencing-documents.ts） */
  referencingDocuments: ReferencingDocuments;
  /** 原件的文件名：原件编号 → 文件名 */
  sourceFileNames: (store: Store, ids: readonly string[]) => Map<string, string>;
  /** 单据里记的往来单位名（送货单的客户、到货单的供应商）有这段文字的编号（含归档的，不分大小写） */
  documentsByPartyName: (store: Store, kind: 'arrival' | 'delivery', text: string) => number[];
  /**
   * 和单据页同一份：list 按种类读单据（includeArchived 含归档的，ids 只读这几张），arrivalRecords 是到货记录
   * （raw 是到货记录的查询，scope.flowIds 只组装这几张到货单），save 保存一张（id 不给是新建，生产任务保存即下达）
   */
  documents: (store: Store) => {
    list: <K extends FlowKind = FlowKind>(kind?: K, includeArchived?: boolean, workbenchDate?: string, ids?: readonly number[]) => FlowDocView<K>[];
    arrivalRecords: (raw?: unknown, scope?: { flowIds?: readonly number[] }) => ArrivalRecord<unknown>[];
    save: <K extends FlowKind>(kind: K, raw: unknown, who: Actor | null | undefined, id?: number) => FlowDocView<K>;
    /** 按编号读一张；没有报 404 */
    get: (id: number) => FlowDocView;
    /** 核对前的预览（摘要给 confirm 比对，按当前数据重算） */
    preview: (id: number, who: Actor | null | undefined) => FlowPreview;
    /** 核对、确认（raw 带预览摘要和期望版本） */
    confirm: (id: number, raw: unknown, who: Actor | null | undefined) => FlowDocView;
    /** 撤销已生效的单据（raw 带期望版本和原因） */
    reverse: (id: number, raw: unknown, who: Actor | null | undefined) => FlowDocView;
    /** 取消还没核对的单据（raw 带期望版本和原因） */
    cancel: (id: number, raw: unknown, who: Actor | null | undefined) => FlowDocView;
  };
  /** 单据批量归档、恢复（和档案同一份做法，raw 是动作和每条的期望版本），逐条返回办成没有 */
  archiveFlowDocuments: (store: Store, raw: unknown, who: Actor | null | undefined) => ArchiveResult<number>;
  /** 已生效的单据只改说明这类栏目（raw 带期望版本），返回改后的单据和有没有真改 */
  updateDocumentInfo: (store: Store, id: number, raw: unknown, who: Actor | null | undefined) => FlowDocView & { changed: boolean };
  /** 每种已生效单据能改的说明字段（数据管理按它判断一次修改是不是只改说明，只改说明的走 updateDocumentInfo） */
  documentInfoFields: { readonly [K in Exclude<FlowKind, 'task'>]: readonly string[] };
  /** 单据按界面叫法筛状态（和列表的状态筛选同一个比法）；没给状态都算对上 */
  matchesFlowStatus: (row: Omit<Parameters<typeof flowStatusText>[0], 'kind'>, kind: FlowKind, status: string) => boolean;
  /** 人说的旧叫法（已确认收货、已冲销这类）按存的状态认；不是这些旧叫法是 undefined */
  matchesFlowSaying: (row: { status?: string; replacedBy?: unknown }, kind: FlowKind, word: string) => boolean | undefined;
};
