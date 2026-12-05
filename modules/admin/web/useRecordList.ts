import { useEffect, useRef } from 'react';
import type { DataManagementApi } from '../shared/index';
import { RecordKit, useLoad, useResettingPage } from '../../core/web/index';
import { readRecords, readWorkspaces } from './data-api';
import { managedModule, type ListedRecord } from './record-types';

type ManagedList = DataManagementApi['GET /management/records']['response'];
type WorkspaceLists = DataManagementApi['GET /management/workspaces']['response'];
/** 读到的列表：一个业务模块的一页（带新建模板和条数），或 AI 识别工作区的（在用的、归档的） */
type RecordData = ManagedList | WorkspaceLists;
type WorkspaceRow = WorkspaceLists['active'][number];

/** 识别文件整理成和业务记录一样的样子：版本号是 revision，名称是文件名 */
const workspaceRecord = (r: WorkspaceRow, archived: boolean): ListedRecord => ({
  record: { ...r, id: r.id, version: r.revision, archived, name: r.fileName },
});
/** 识别文件按文件名或编号搜（识别文件不多，读全部、在页面上筛） */
const workspaceMatches = (q: string) => (r: ListedRecord) =>
  [r.record.name, r.record.id].join(' ').toLowerCase().includes(q.toLowerCase());

/** 列表上的记录和条数：换模块时上一个模块的数据还没换掉，模块对不上的当没读到 */
function shownList(module: string, data: RecordData | null, q: string) {
  if (module === 'workspaces' && data && 'active' in data) {
    const all = [...data.active.map((r) => workspaceRecord(r, false)), ...data.archived.map((r) => workspaceRecord(r, true))];
    const records = q ? all.filter(workspaceMatches(q)) : all;
    return { records, count: { shown: records.length, total: all.length }, template: null, page: undefined };
  }
  if (data && 'records' in data && data.module === module)
    return {
      records: data.records,
      count: { shown: data.filteredRecords, total: data.totalRecords },
      template: data.template,
      // 页码超出时服务端落到最后一页，读完以后按它给的显示
      page: data.page,
    };
  return null;
}

/**
 * 数据管理一个模块的列表：业务模块按页读（q 按名称、单号、客户名、供应商名搜，换模块、换关键字回第一页），打字连着改只读最后一次；
 * AI 识别工作区把进行中的和回收站的拼成一张表，在页面上按文件名筛。慢的旧回答不覆盖新的（useLoad）。
 * onError 每次渲染可能是新的函数：记在 ref 里取最新的。
 */
export function useRecordList(module: string, q: string, onError: (message: string) => void) {
  const search = q.trim();
  const [page, setPage] = useResettingPage(module + '|' + search);
  const workspaces = module === 'workspaces';
  const list = useLoad<RecordData>(
    workspaces ? 'workspaces' : JSON.stringify([module, search, page]),
    () => (workspaces ? readWorkspaces() : readRecords(managedModule(module), { q: search || undefined, page })),
    undefined,
    RecordKit.READ_WAIT_MS,
  );
  const report = useRef(onError);
  useEffect(() => {
    report.current = onError;
  });
  useEffect(() => {
    if (list.error) report.current(list.error);
  }, [list.error]);
  const shown = shownList(module, list.data, search);
  return {
    loaded: !!shown,
    template: shown?.template ?? null,
    records: shown?.records ?? [],
    /** 筛出来几条、一共几条；还没读到是 null */
    count: shown?.count ?? null,
    /** 业务模块按页读：第几页（识别文件不分页） */
    page: workspaces ? null : list.loading ? page : (shown?.page ?? page),
    setPage,
    load: list.reload,
  };
}
