import { isFlowKind } from '../../flow/shared/index.js';
import { DataRow, EmptyState, MenuItem, MoreMenu, SelectAll, SelectRow, StatusChip, TableRegion } from '../../core/web/index';
import { recordLabel, recordStatus } from './record-refs';
import { textOf, type DataAction, type ListedRecord } from './record-types';

/** 这一行的客户或供应商（订单、送货是客户，采购、到货是供应商；档案这类没有） */
const partyOf = (r: ListedRecord) => textOf(r.record.customerName) || textOf(r.record.supplierName);

/**
 * 数据管理的记录列表，和别处的列表一个样子（TableRegion、DataRow、勾选框同一套件）：勾选、单号或名称、客户或供应商、状态、“更多”。
 * 点行（或回车）就是“编辑”：业务记录打开编辑窗（已生效的到货、送货、完工单打开只改说明的窗口），AI 识别文件去识别页打开；
 * 已撤销、已取消、已被更正替代的单据不能改，行不能点。数据管理没有详情面板，低频的动作（确认单据、更正、出入库 / 盘点、
 * 归档 / 恢复、复制为新识别任务、删除）留在每行的“更多”里。
 */
export default function RecordTable({
  module,
  loaded,
  searching,
  rows,
  selected,
  setSelected,
  busy,
  act,
  edit,
  editable,
  remove,
  extra,
  openWorkspace,
}: {
  module: string;
  /** 列表读到了没有：读到了还没有记录才说空 */
  loaded: boolean;
  /** 搜索框里有字：空着时说“没有匹配的记录” */
  searching: boolean;
  /** 按搜索筛过的那些 */
  rows: ListedRecord[];
  selected: (number | string)[];
  setSelected: (next: (number | string)[]) => void;
  busy: boolean;
  /** 直接办的动作（归档、恢复、确认单据、复制为新识别任务） */
  act: (action: DataAction, rows: ListedRecord[]) => void;
  /** 打开编辑窗 */
  edit: (row: ListedRecord) => void;
  /** 这一行能不能编辑（已撤销、已取消、已被更正替代的单据不能） */
  editable: (row: ListedRecord) => boolean;
  /** 删除：业务记录先看影响清单，AI 识别文件先确认 */
  remove: (row: ListedRecord) => void;
  /** 这一行“更多”里另有的动作（库存品的出入库 / 盘点、已入库到货单的更正），和业务页面同一个窗口 */
  extra: (row: ListedRecord) => { label: string; run: () => void }[];
  openWorkspace: (id: string) => void;
}) {
  const workspaces = module === 'workspaces';
  // 点行打开什么：识别文件去识别页，能改的记录开编辑窗；办着事时不开
  const open = (r: ListedRecord) =>
    workspaces || editable(r)
      ? () => {
          if (busy) return;
          if (workspaces) openWorkspace(String(r.record.id));
          else edit(r);
        }
      : undefined;
  // 客户或供应商那一列：这一页都没有就不画
  const customers = rows.some((r) => textOf(r.record.customerName)),
    suppliers = rows.some((r) => textOf(r.record.supplierName));
  const partyHead = customers && suppliers ? '客户或供应商' : customers ? '客户' : suppliers ? '供应商' : '';
  const status = (r: ListedRecord) =>
    r.record.archived ? <StatusChip>已归档</StatusChip> : recordStatus(module, r.record);
  const menu = (r: ListedRecord) => (
    <MoreMenu label={'更多操作 ' + recordLabel(r.record)}>
      {!workspaces && isFlowKind(module) && r.record.status === 'draft' && (
        <MenuItem disabled={busy} onClick={() => act('confirm', [r])}>
          确认单据
        </MenuItem>
      )}
      {!workspaces &&
        extra(r).map((a) => (
          <MenuItem key={a.label} disabled={busy} onClick={a.run}>
            {a.label}
          </MenuItem>
        ))}
      <MenuItem disabled={busy} onClick={() => act(r.record.archived ? 'restore' : 'archive', [r])}>
        {r.record.archived ? '恢复' : '归档'}
      </MenuItem>
      {workspaces && (
        <MenuItem disabled={busy || !!r.record.archived} onClick={() => act('fork', [r])}>
          复制为新识别任务
        </MenuItem>
      )}
      <MenuItem danger disabled={busy} onClick={() => remove(r)}>
        删除
      </MenuItem>
    </MoreMenu>
  );
  return (
    <div className="adm-data-table">
      <TableRegion label="数据管理记录列表">
        <table>
          <thead>
            <tr>
              <th>
                <SelectAll
                  keys={rows.map((x) => x.record.id)}
                  selected={selected}
                  set={setSelected}
                  label="全选数据管理筛选结果"
                />
              </th>
              <th>{workspaces ? '文件名' : '单号或名称'}</th>
              {partyHead && <th className="col-mid">{partyHead}</th>}
              <th>状态</th>
              <th aria-label="操作" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <DataRow key={r.record.id} open={open(r)}>
                <td>
                  <SelectRow
                    value={r.record.id}
                    selected={selected}
                    set={setSelected}
                    label={'选择 ' + recordLabel(r.record)}
                  />
                </td>
                {/* 内部编号不摆在每行，排查问题时在编辑窗最下面看 */}
                <td className="adm-data-name">
                  <strong>{recordLabel(r.record)}</strong>
                </td>
                {partyHead && <td className="col-mid">{partyOf(r) || '—'}</td>}
                <td>{status(r)}</td>
                <td className="adm-data-more">{menu(r)}</td>
              </DataRow>
            ))}
            {loaded && !rows.length && (
              <tr>
                <td colSpan={partyHead ? 5 : 4}>
                  <EmptyState
                    title={searching ? '没有匹配的记录' : '这个模块还没有记录'}
                    description={searching ? '换个关键词，或清空搜索再看。' : '在上面换一个业务模块再看。'}
                  />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </TableRegion>
    </div>
  );
}
