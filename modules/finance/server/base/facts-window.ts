import { financeFacts as financeFactsSocket } from '../../../finance-facts/server/index.js';

/*
 * 财务取数窗口：财务用插座 financeFacts 只经这个文件，别的文件从这里取；只露财务真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
type Facts = typeof financeFactsSocket;
export const financeFacts: {
  /** 日期段里算数的订单表头 */
  orders: Pick<Facts['orders'], 'between'>;
  /** 往来单位名和选项 */
  parties: Pick<Facts['parties'], 'names' | 'options'>;
  /** 采购明细、采购退货 */
  purchases: Pick<Facts['purchases'], 'hasConfirmedReturn' | 'lines' | 'returnLines' | 'returnRows' | 'returnsOfArrivals'>;
  /** 来源单据：种类、表头、变动、原文和快照、明细的显示和金额 */
  sources: Pick<
    Facts['sources'], 'arrivalSize' | 'changes' | 'checkSnapshotDocument' | 'heads' | 'kinds' | 'lineDisplay' | 'lineValue' | 'read' | 'texts'
  >;
  /** 库存流水：种类、流水和结余、撤销和原单、送货出库 */
  stock: Pick<
    Facts['stock'],
    | 'adjustIds' | 'arrivalReversalDates' | 'balancesBefore' | 'completionOriginals' | 'deliveryOutflows' | 'kinds' | 'maxRowid'
    | 'movements' | 'previewMovement' | 'reversalOriginals' | 'reversedArrivals' | 'undoneArrivals'
  >;
} = financeFactsSocket;
