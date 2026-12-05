import { arrivalProgresses } from './operations.js';

/** 采购单、到货单下面列出每次到货（含更正）的区块 */
const ARRIVAL_HISTORY_TITLE = '到货记录';

/**
 * 采购单状态全站一套叫法：待订货、待到货、部分到货、已到齐（另有已取消）。
 * 表里只存 待订货 / 已订货 / 已取消；部分到货、全部到货是按到货单现算的到货进度。
 * 左列是采购单视图的 status（存的状态叠上到货进度），这里只换说法，筛选仍按左列的值。
 */
const purchaseStatusOptions = [
  ['待订货', '待订货'],
  ['已订货', '待到货'],
  ['部分到货', '部分到货'],
  ['全部到货', '已到齐'],
  ['已取消', '已取消'],
] as const;
function purchaseStatusLabel(status: string | undefined | null) {
  return purchaseStatusOptions.find(([value]) => value === status)?.[1] || status || '';
}
/** 采购单的到货进度（未到货 / 部分到货 / 全部到货）换成同一套叫法：待到货 / 部分到货 / 已到齐。 */
function arrivalProgressText(progress: string | undefined | null) {
  return progress === '未到货' ? '待到货' : purchaseStatusLabel(progress);
}
/** 一张采购单现在的状态（叫法同上）：已取消优先，没到货的看订货状态，到了的看到货进度。 */
function purchaseState(row: { businessStatus?: string | null; status?: string | null }) {
  if ((row.businessStatus || row.status) === '已取消') return '已取消';
  return purchaseStatusLabel(row.status || row.businessStatus);
}

export const purchaseDisplay = {
  ARRIVAL_HISTORY_TITLE,
  arrivalProgresses,
  purchaseStatusOptions,
  purchaseStatusLabel,
  purchaseState,
  arrivalProgressText,
};
