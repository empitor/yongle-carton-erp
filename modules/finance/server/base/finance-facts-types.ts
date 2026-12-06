/**
 * typeof financeFacts 就是插座类型 FinanceFacts（正本在 modules/finance-facts/server/sockets/finance-facts.ts），
 * 财务这边要起名的形状从它取，不另写一份。
 */
import type { financeFacts } from '../../../finance-facts/server/index.js';

type Facts = typeof financeFacts;

export type SourceHead = ReturnType<Facts['sources']['heads']>[number];
export type SourceText = ReturnType<Facts['sources']['texts']>[number];
export type StockMovement = ReturnType<Facts['stock']['movements']>[number];
export type ReversalOriginal = ReturnType<Facts['stock']['reversalOriginals']>[number][number];
