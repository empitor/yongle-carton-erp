// 业务记录共用件：列表、单元格、详情块、路由、动作和关联读取。客户产品订单、采购库存的列表页用得最多，
// 单据流转、删除归档、业务总览、数据管理也用几样。合成一个对象经 index.ts 对外，只在按需加载的页面里用。
// 带类型参数的类型从 index.ts 单独转出，其余类型放 RecordKitTypes。
import type { ActionLists } from './record-action-types';
import BusinessRecords from './BusinessRecords';
import { InfoBlock, InfoBlocks, type InfoBlockRow } from './InfoBlocks';
import { archivedTag, PartyCells, partyHead, type SortRecordHead } from './record-cells';
import { useAgentRecord, useRecordContext } from './record-context';
import { archivedRoute, recordRoute, routeDates, type RouteDates } from './record-route';
import { FixedValue, FormWarning, RecordContextKind, RecordContextLinks, RecordScopeCheck, RecordSectionHeading } from './RecordParts';
import { useBusinessRecordActions } from './useBusinessRecordActions';
import { useCatalog } from './useCatalog';
import { READ_WAIT_MS } from './data-hooks';
import { recordLabel, useFreshView, usePageEdge, type LifecycleOptions } from './useRecordSelection';
import { useRelatedRecord } from './useRelatedRecord';
import { edited } from './versioned-form';

export const RecordKit = {
  READ_WAIT_MS,
  BusinessRecords,
  InfoBlock,
  InfoBlocks,
  archivedTag,
  PartyCells,
  partyHead,
  recordLabel,
  archivedRoute,
  recordRoute,
  routeDates,
  edited,
  useCatalog,
  useFreshView,
  usePageEdge,
  useAgentRecord,
  useRecordContext,
  useBusinessRecordActions,
  useRelatedRecord,
  FixedValue,
  FormWarning,
  RecordContextKind,
  RecordContextLinks,
  RecordScopeCheck,
  RecordSectionHeading,
};

export interface RecordKitTypes {
  ActionLists: ActionLists;
  InfoBlockRow: InfoBlockRow;
  LifecycleOptions: LifecycleOptions;
  RouteDates: RouteDates;
  SortRecordHead: SortRecordHead;
}
