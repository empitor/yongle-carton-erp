import type { DatabaseSync } from 'node:sqlite';
import { flowStatus, type FlowKind } from '../../flow/shared/index.js';
import { financeSources, type FinanceSourceKind } from '../shared/index.js';
import { flowReads } from '../../flow/server/index.js';
import { operationsReads } from '../../operations/server/index.js';

const sourceKinds = new Map<FlowKind, Exclude<FinanceSourceKind, 'stock'>>([
  ['arrival', financeSources.arrival], ['delivery', financeSources.delivery], ['production', financeSources.production],
]);
const sourceStatuses = new Map<DocumentHead['status'], 'confirmed' | 'reversed'>([
  [flowStatus.confirmed, 'confirmed'], [flowStatus.reversed, 'reversed'],
]);
const documentKinds = [...sourceKinds.keys()];
const documentStatuses = [...sourceStatuses.keys()];
type DocumentHead = ReturnType<typeof flowReads.documentHeads>[number];

function documentHead(row: DocumentHead) {
  const kind = sourceKinds.get(row.kind);
  const status = sourceStatuses.get(row.status);
  if (!kind || !status) throw new Error(`来源单据 ${row.id} 的种类或状态不符合财务取数范围`);
  return { kind, id: row.id, version: row.version, status, date: row.date };
}

function adjustmentHead(row: ReturnType<typeof operationsReads.adjustmentHeads>[number]) {
  return { kind: financeSources.stock, id: row.id, version: row.version, status: 'confirmed' as const, date: row.date };
}

/** 先按原顺序交单据，最后交按登记顺序排列的盘点流水。表头扫描不读原文。 */
export function heads(db: DatabaseSync) {
  const documents = flowReads.documentHeads(db, documentKinds, documentStatuses).map(documentHead);
  return [...documents, ...operationsReads.adjustmentHeads(db).map(adjustmentHead)];
}

/** 每个有引用的模块只读一批。单据内容仍由补扫逐张解析。 */
export function texts(db: DatabaseSync, refs: readonly { kind: string; id: string }[]) {
  const documents: { kind: FlowKind; id: string }[] = [];
  const adjustments: string[] = [];
  for (const { kind, id } of refs) {
    if (kind === financeSources.stock) adjustments.push(id);
    else {
      const match = documentKinds.find((k) => sourceKinds.get(k) === kind);
      if (match) documents.push({ kind: match, id });
    }
  }
  const documentTexts = documents.length ? flowReads.documentTexts(db, documents, documentStatuses).map((row) => ({
    ...documentHead(row), number: row.number, at: row.at, text: row.text,
  })) : [];
  const adjustmentTexts = adjustments.length ? operationsReads.adjustmentTexts(db, adjustments).map((row) => ({
    ...adjustmentHead(row), number: row.number, at: row.at, text: row.text,
  })) : [];
  return [...documentTexts, ...adjustmentTexts];
}
