import { RecordKit, useBusinessRevision, useLoad } from '../../core/web/index';
import { RECENT_DAYS } from '../shared/index.js';
import { readFlowDaily, readFlowPage, type FlowPageQuery } from './flow-api';
import { operationsOrderBatches } from '../../operations/web/index';
import type { OrderBatchView } from '../../operations/shared/index.js';
import { isWarehouseDoc, type WarehouseKind } from './warehouse-list';

// 默认只读还要处理的加最近 RECENT_DAYS 天的（和服务端不给天数时一样）；搜索、筛到更早的日期、打开更早的单据时再读全部。

/** 到货页的待到货订货单：读不到时页头和待到货按没有订货单显示，不挡住到货记录 */
const readBatches = (kind: WarehouseKind): Promise<OrderBatchView[]> =>
  kind === 'arrival' ? operationsOrderBatches.readOrderBatches().catch(() => []) : Promise.resolve([]);

/** 还没读到已归档的时的空列表（同一个，免得每次渲染都像换了一份） */
const noDocs: never[] = [];

/**
 * 到货、送货页要读的数据：到货、送货记录（full 为 false 时只读待处理和最近 RECENT_DAYS 天的），
 * 到货页另读待到货的订货单；“已归档”这一档（archivedQuery 给了）才读已归档的单据，由服务端按到货、送货页的规则筛、分页，只读这一页。
 * 记录的每行自己带着采购单编号和单号，不另读采购单。业务数据变了（erp-business-changed）就重读。
 */
export function useWarehouseData(kind: WarehouseKind, full: boolean, actorId: unknown, archivedQuery: FlowPageQuery | null) {
  const [revision] = useBusinessRevision();
  const main = useLoad(
    actorId ? [kind, full, actorId].join('|') : null,
    () =>
      Promise.all([readFlowDaily(kind, full ? null : RECENT_DAYS), readBatches(kind)]).then(([d, batches]) => ({
        records: d.records,
        recentFrom: full ? '' : d.from || '',
        batches,
      })),
    revision,
  );
  // 已归档的单据（“已归档”这一档才读）：这一页，和另两档同一张表、同一套筛选；搜索连着打字等一会儿只读最后一次
  const archived = useLoad(
    archivedQuery && actorId ? JSON.stringify([actorId, archivedQuery]) : null,
    () =>
      readFlowPage({ ...archivedQuery, kind }).then((page) => ({
        rows: page.rows.filter(isWarehouseDoc(kind)),
        total: page.filteredRecords,
        page: page.page,
      })),
    revision,
    RecordKit.READ_WAIT_MS,
  );
  const data = actorId ? main.data : null;
  return {
    records: data?.records || [],
    archivedRows: archived.data?.rows ?? noDocs,
    /** 已归档的筛出一共多少条、服务端给的实际页码 */
    archivedTotal: archived.data?.total ?? 0,
    archivedPage: archived.data?.page,
    archivedLoading: archived.loading,
    batches: data?.batches || [],
    revision,
    // 第一次读完记录以后，才能判断链接打开的单据在不在里面
    loaded: !!main.data,
    recentFrom: data?.recentFrom || '',
    error: main.error || archived.error,
    busy: main.loading,
  };
}

