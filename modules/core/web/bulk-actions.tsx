import { useState, type ReactNode } from 'react';
import { notify } from './events';
import type { RecordAction } from './Actions';

/** 办理窗口关了（close）或办成了（done，带一句结果） */
type Ends = { close: () => void; done: (message: string) => void };
/** 一种记录的批量操作：主操作、次要、“更多”，和按开着的窗口画出来的样子（窗口里的单子按现在勾选的行算） */
type Bulk<D> = { primary?: RecordAction; secondary?: RecordAction; more: RecordAction[]; dialog?: (d: D, e: Ends) => ReactNode };
export type BulkPlanner<R, D> = (rows: R[], open: (d: D) => void) => Bulk<D>;

export type BulkActions = { primary?: RecordAction; secondary?: RecordAction; more: RecordAction[]; dialogs: ReactNode };

export function useBulkActions<R, D>(plan: BulkPlanner<R, D>, rows: R[], enabled: boolean, clear: () => void): BulkActions {
  const [dialog, setDialog] = useState<D | null>(null);
  if (!enabled) return { more: [], dialogs: null };
  const close = () => setDialog(null);
  const done = (message: string) => {
    close();
    clear();
    notify(message);
  };
  const bulk = plan(rows, (next) => setDialog(next));
  return { ...bulk, dialogs: dialog === null ? null : bulk.dialog?.(dialog, { close, done }) };
}
