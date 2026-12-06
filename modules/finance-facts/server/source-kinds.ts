import type { FinanceSourceKind } from '../shared/source-kinds.js';

/** 来源种类的值：每个种类一项、值就是种类（少一项、写错都编译不过）；本模块的取数直接引这里 */
const source = { delivery: 'delivery', arrival: 'arrival', production: 'production', stock: 'stock' } as const satisfies {
  [K in FinanceSourceKind]: K;
};
const kinds: readonly FinanceSourceKind[] = [source.delivery, source.arrival, source.production, source.stock];

export const financeSources = { ...source, kinds };
