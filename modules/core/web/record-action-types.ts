import type { RecordAction } from './Actions';

/**
 * 详情头部各类记录的动作清单：steps 是按顺序的下一步（第一个是主按钮），extra 是低频动作，danger 是取消这类危险项。
 * 只排清单，不办事：办事的函数由 useRecordActions 传进来。
 */
export type ActionLists = { steps: RecordAction[]; extra: RecordAction[]; danger: RecordAction[]; leadEdit: boolean };
/** Plan 是这条记录的“下一步”，Dialog 是要打开的办理窗口：形状都由用的一方定 */
export type ActionContext<R, StatusAction extends string, Plan = never, Dialog = never> = {
  row: R;
  plan: Plan | null;
  working: boolean;
  localAdmin: boolean;
  /** 改状态并提示一句 */
  saveStatus: (action: StatusAction, message: string) => void;
  /** 打开取消确认窗（写原因） */
  ask: (title: string, message: string, label: string, done: string) => void;
  setDialog: (dialog: Dialog | null) => void;
  onEdit: () => void;
  edit: RecordAction;
};
