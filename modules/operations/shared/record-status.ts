import { type RecordStatusAction, orderStatusRules, recordStatusActions } from '../../sales/shared/index.js';

type RecordStatusRule = (typeof orderStatusRules)[RecordStatusAction];

/** 采购单（按单头的状态 baseStatus）：恢复时已经到过货的回到已订货，没到过的回到待订货（服务端定） */
export const purchaseStatusRules: Record<RecordStatusAction, RecordStatusRule> = {
  confirm: { from: ['待订货'], to: '已订货' },
  revert: { from: ['已订货'], to: '待订货' },
  cancel: { from: ['待订货', '已订货'], to: '已取消' },
  reinstate: { from: ['已取消'], to: '待订货' },
};

/** 从 from 改成 to 是哪个动作；不是这四个动作之一返回 null（比如改成生产中） */
export function statusActionFor(entity: 'orders' | 'purchases', from: string, to: string): RecordStatusAction | null {
  const rules = entity === 'orders' ? orderStatusRules : purchaseStatusRules;
  for (const action of recordStatusActions) {
    const rule = rules[action];
    const target = entity === 'purchases' && action === 'reinstate' ? ['待订货', '已订货'] : [rule.to];
    if (rule.from.includes(from) && target.includes(to)) return action;
  }
  return null;
}
