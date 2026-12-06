/**
 * 取数窗口交给财务的来源种类（送货单、到货单、完工单、盘点调整流水），与财务事件和观察记录里的值相同。
 * 前后端都用这个类型，从 index.ts 出去；值只在服务端用，在 modules/finance-facts/server/source-kinds.ts
 * （财务经插座 financeFacts.sources.kinds 拿全部种类）。
 */
export type FinanceSourceKind = 'delivery' | 'arrival' | 'production' | 'stock';
