/**
 * 取数窗口交给财务的来源种类，与财务事件和观察记录里的值相同。
 * 值只在服务端用（本模块的取数直接引这里，财务经插座 financeFacts.sources.kinds 拿全部种类）；种类的类型 FinanceSourceKind
 * 前后端都用，从 index.ts 出去。
 */
const source = { delivery: 'delivery', arrival: 'arrival', production: 'production', stock: 'stock' } as const;
const kinds = [source.delivery, source.arrival, source.production, source.stock] as const;

export const financeSources = { ...source, kinds };
export type FinanceSourceKind = (typeof kinds)[number];
