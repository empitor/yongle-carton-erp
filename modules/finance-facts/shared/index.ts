/** 取数窗口交给财务的来源种类，与财务事件和观察记录里的值相同。 */
const source = { delivery: 'delivery', arrival: 'arrival', production: 'production', stock: 'stock' } as const;
const kinds = [source.delivery, source.arrival, source.production, source.stock] as const;

export const financeSources = { ...source, kinds };
export type FinanceSourceKind = (typeof kinds)[number];
