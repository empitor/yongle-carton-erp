import type { financeFacts } from '../../../finance-facts/server/index.js';

type Facts = typeof financeFacts;

export type SourceHead = ReturnType<Facts['sources']['heads']>[number];
export type SourceText = ReturnType<Facts['sources']['texts']>[number];
export type StockMovement = ReturnType<Facts['stock']['movements']>[number];
export type ReversalOriginal = ReturnType<Facts['stock']['reversalOriginals']>[number][number];
