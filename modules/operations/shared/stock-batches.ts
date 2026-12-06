/**
 * 成品批次接口的回答形状（GET /flow/stock-batches/:id）：服务端组装（modules/operations/server/stock/stock-batches.ts），
 * 单据流转的接口表和界面都按它读。批次怎么推算见 modules/operations/server/stock/batch-split.ts。
 */
/** 接口返回给界面的一批（modules/operations/server/stock/stock-batches.ts 组装）。数量都已换成文字，单位成品“只”、原材料“张”。 */
export type StockBatchView = {
  key: string;
  kind: 'batch' | 'other';
  date: string;
  /** 其他入库的类型；完工批次是“完工入库” */
  label: string;
  inQuantity: string;
  remaining: string;
  remainingUnits: number;
  /** 完工单（数据库编号和单号）；其他入库为空 */
  documentId: number | null;
  number: string | null;
  /** 完工单的版本号，改批次备注时带上（POST /api/flow/:id/info）；其他入库为空 */
  documentVersion: number | null;
  taskId: number | null;
  taskNumber: string | null;
  orders: { id: number; number: string; customerName: string }[];
  /** 用料：纸板名称和实际用量（张）；材质、楞型有才给（判断这批料好坏最关键），尺寸名称里已经有，不另给 */
  materials: { stockId: number; name: string; material: string; flute: string; quantity: string }[];
  /** 完工批次是完工单上的实际操作人；其他入库是登记那笔流水的人 */
  operator: string;
  notes: string;
  /** 其他入库的原因：那笔流水的备注（出入库窗口里填的用途、盘点原因）；完工批次为空 */
  reason: string;
};

export type StockBatchesResponse = {
  stockItemId: number;
  unit: string;
  balance: string;
  /** 还有货的全部批次，新的在前 */
  open: StockBatchView[];
  /** 已发完的批次，新的在前；默认只给最近 20 个 */
  depleted: StockBatchView[];
  depletedTotal: number;
  /** 实际库存和各批剩余之和对不上的数（只），0 表示对得上 */
  unmatchedUnits: number;
  unmatched: string;
};
