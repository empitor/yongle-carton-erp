import { title } from './lookups';
import type { FlowDesk } from './useFlowDesk';
import type { FlowKind } from '../shared/index.js';
import { ListSummary, PageHeading } from '../../core/web/index';
import type { FlowMetrics } from './flow-api';

/** 统计还没读到时 */
const noMetrics: FlowMetrics = { open: 0, overdue: 0, completable: 0, waiting: 0 };

/**
 * 生产任务、完工记录页的页头：一行统计（未完工、逾期；待入库）和主按钮。统计由服务端算（单据列表的 metrics），还没读到时是 0。
 * 生产任务页主按钮“安排生产”（plan 打开安排生产窗口），次要“登记完工”；完工记录页主按钮“登记完工”。
 */
export default function FlowPageHeading({
  desk,
  kind,
  metrics,
  plan,
}: {
  desk: FlowDesk;
  kind: FlowKind;
  metrics: FlowMetrics | undefined;
  plan: () => void;
}) {
  const { canEdit, busy } = desk,
    m = metrics ?? noMetrics;
  // 页头一行统计：只在这里出现一次
  const summary =
    kind === 'task'
      ? [
          { label: '未完工', value: m.open },
          { label: '逾期', value: m.overdue },
        ]
      : kind === 'production'
        ? [{ label: '待入库', value: m.waiting }]
        : [];
  const completable = m.completable;
  const shown = canEdit && (kind === 'task' || kind === 'production');
  return (
    <PageHeading
      title={title(kind)}
      meta={summary.length ? <ListSummary items={summary} /> : undefined}
      secondary={
        shown &&
        kind === 'task' && {
          label: '登记完工',
          disabled: busy || !completable,
          title: completable ? undefined : '没有已下达、没做完的任务',
          onClick: () => void desk.openCompletion([]),
        }
      }
      primary={
        shown && {
          label: kind === 'task' ? '安排生产' : '登记完工',
          disabled: busy || desk.opening > 0,
          onClick: () => (kind === 'task' ? plan() : void desk.openCompletion([])),
        }
      }
    />
  );
}
