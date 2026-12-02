import type { RecordAction } from './Actions';
import type { RecordDialog } from './slots';
import type { RecordPlan } from './record-slot-data';

/**
 * 详情头部各类记录的动作清单：steps 是按顺序的下一步（第一个是主按钮），extra 是低频动作，danger 是取消这类危险项。
 * 只排清单，不办事：办事的函数由 useRecordActions 传进来。
 */
export type ActionLists = { steps: RecordAction[]; extra: RecordAction[]; danger: RecordAction[]; leadEdit: boolean };
export type ActionContext<R, StatusAction extends string> = {
  row: R;
  plan: RecordPlan | null;
  working: boolean;
  localAdmin: boolean;
  /** 改状态并提示一句 */
  saveStatus: (action: StatusAction, message: string) => void;
  /** 打开取消确认窗（写原因） */
  ask: (title: string, message: string, label: string, done: string) => void;
  setDialog: (dialog: RecordDialog | null) => void;
  onEdit: () => void;
  edit: RecordAction;
};
