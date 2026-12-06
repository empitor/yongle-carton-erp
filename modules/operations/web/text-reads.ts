// 给别的模块前端的显示写法，合成插座值经 index.ts 对外：只引基础的金额写法，不引界面件
import { displayAmount } from '../../core/shared/index';
import type { OperationsTextReads } from './sockets/operations-text-reads';

/** 金额：千分位、两位小数起，多余尾零去掉；算不出来写“待定”。 */
function amountText(value: string | number | null | undefined) {
  if (value == null || value === '') return '待定';
  try {
    return displayAmount(String(value));
  } catch {
    return '待定';
  }
}

export const operationsTextReads: OperationsTextReads = { amountText };
