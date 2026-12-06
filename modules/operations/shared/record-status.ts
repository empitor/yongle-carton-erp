import type { RecordStatusAction, orderStatusRules } from '../../sales/shared/index.js';

type RecordStatusRule = (typeof orderStatusRules)[RecordStatusAction];

/** 采购单（按单头的状态 baseStatus）：恢复时已经到过货的回到已订货，没到过的回到待订货（服务端定） */
export const purchaseStatusRules: Record<RecordStatusAction, RecordStatusRule> = {
  confirm: { from: ['待订货'], to: '已订货' },
  revert: { from: ['已订货'], to: '待订货' },
  cancel: { from: ['待订货', '已订货'], to: '已取消' },
  reinstate: { from: ['已取消'], to: '待订货' },
};

