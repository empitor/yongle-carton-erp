import type { ReactNode } from 'react';

/** 一行要用的小件：点开详情的单号/名称、附属关系的连接线和标签、是否已归档。 */
export type RecordCellContext<R> = {
  rowKey: (row: R, text: string) => ReactNode;
  familyMark: (row: R) => ReactNode;
  familyTag: (row: R) => ReactNode;
  isArchived: (row: R) => boolean;
};
export type CellProps<R> = { row: R; cell: RecordCellContext<R> };

export type SortRecordHead = (text: string, column: 'first' | 'due', className?: string) => ReactNode;

export const archivedTag = <span className="record-state">已归档</span>;

/** 客户、供应商列表一行的栏目 */
type PartyRow = { name: string; contact: string; phone: string; address: string; notes: string };

export function PartyCells<R extends PartyRow>({ row, cell }: CellProps<R>) {
  return (
    <>
      <td className="cell-wrap">
        {cell.rowKey(row, row.name)}
        {cell.isArchived(row) && archivedTag}
      </td>
      <td>{row.contact || '—'}</td>
      <td>{row.phone || '—'}</td>
      {/* m-long：手机卡片里不占行的长字段，点开详情看（src/mobile/mobile.css） */}
      <td className="cell-wrap col-mid m-long">{row.address || '—'}</td>
      <td className="cell-wrap col-low m-long">{row.notes || '—'}</td>
    </>
  );
}


export const partyHead = (sortHead: SortRecordHead, noun: string) => (
  <>
    {sortHead(noun, 'first')}
    <th>联系人</th>
    <th>联系方式</th>
    <th className="col-mid">地址</th>
    <th className="col-low">备注</th>
  </>
);
