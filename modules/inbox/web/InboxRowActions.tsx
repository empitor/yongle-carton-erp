import { pageHref } from '../../core/shared/index';
import { ActionBar, type RecordAction } from '../../core/web/index';
import { importable } from './InboxDetail';
import type { ConvertedKind, InboxItem, InboxStatus } from '../shared/index';

/**
 * 列表行不放按钮，点行开详情；所有动作都在详情头部：
 * 能识别的文件主按钮“转订单”，转到货次要（唛头不识别，在产品里直接上传）；文字消息主按钮“新建订单”，次要“标为已处理”。
 * 标为已处理、忽略这类少用的收进“更多”。没有权限的不显示。
 * 已处理的：建过订单的主按钮“查看订单”，转过 AI 导入的“查看导入任务”。
 */
export default function InboxRowActions({
  row,
  canEdit,
  busy,
  convert,
  createOrder,
  setRowStatus,
}: {
  row: InboxItem;
  canEdit: boolean;
  busy: boolean;
  convert: (row: InboxItem, kind: ConvertedKind) => void;
  createOrder: (row: InboxItem) => void;
  setRowStatus: (row: InboxItem, next: InboxStatus, message: string) => void;
}) {
  const hidden = !canEdit;
  if (row.status !== 'pending') {
    // 建出的订单还在就能点过去（归档了带上归档）；永久删除了的不给链接
    const order = row.order && !row.order.deleted ? row.order : null;
    const viewOrder: RecordAction[] = order
      ? [{ label: '查看订单', href: pageHref('orders', { order: order.id, archived: order.archived }) }]
      : [];
    if (row.convertedKind && row.convertedRef) {
      const task: RecordAction = { label: '查看导入任务', href: pageHref('ai-import', { workspace: row.convertedRef }) };
      return order ? <ActionBar primary={viewOrder} secondary={[task]} /> : <ActionBar primary={[task]} />;
    }
    // 直接新建的订单还在时不能改状态；订单永久删除了才能恢复待处理重新建
    const restore: RecordAction = {
      label: '恢复待处理',
      hidden,
      disabled: busy,
      onClick: () => setRowStatus(row, 'pending', '已恢复到待处理。'),
    };
    return <ActionBar primary={viewOrder} secondary={order ? [] : [restore]} />;
  }
  const done: RecordAction = {
    label: '标为已处理',
    hidden,
    disabled: busy,
    onClick: () => setRowStatus(row, 'converted', '已标为已处理，可在“已处理”里查看。'),
  };
  const ignore: RecordAction = {
    label: '忽略',
    hidden,
    disabled: busy,
    onClick: () => setRowStatus(row, 'ignored', '已忽略，可在“已忽略”里恢复。'),
  };
  if (row.fileName && importable.test(row.fileName))
    return (
      <ActionBar
        primary={[{ label: '转订单', hidden, disabled: busy, onClick: () => convert(row, 'order') }]}
        secondary={[
          { label: '转到货', hidden, disabled: busy, onClick: () => convert(row, 'arrival') },
        ]}
        more={[done, ignore]}
      />
    );
  return (
    <ActionBar
      primary={[{ label: '新建订单', hidden, disabled: busy, onClick: () => createOrder(row) }]}
      secondary={[done]}
      more={[ignore]}
    />
  );
}
