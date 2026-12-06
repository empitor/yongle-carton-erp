/** 财务从各业务模块的只读出口取得的数据。 */
import { orders } from './orders.js';
import { parties } from './parties.js';
import { purchases } from './purchases.js';
import { sourceContent } from './source-content.js';
import { allSourceKinds, changes, heads, texts } from './sources.js';
import { balancesBefore } from './stock-balances.js';
import { deliveryOutflows } from './stock-deliveries.js';
import { adjustIds, kinds, maxRowid, movements, previewMovement } from './stock-movements.js';
import { arrivalReversalDates, completionOriginals, reversalOriginals, reversedArrivals, undoneArrivals } from './stock-reversals.js';
import type { FinanceFacts } from './sockets/finance-facts.js';

export const financeFacts: FinanceFacts = {
  parties,
  orders,
  purchases,
  sources: { kinds: allSourceKinds, heads, changes, texts, ...sourceContent },
  stock: {
    kinds, movements, previewMovement, balancesBefore, completionOriginals, reversalOriginals,
    reversedArrivals, undoneArrivals, arrivalReversalDates, adjustIds, maxRowid, deliveryOutflows,
  },
};
