import type { DatabaseSync } from 'node:sqlite';
import { flowStatus, type FlowKind } from '../../flow/shared/index.js';
import type { FinanceSourceKind } from '../shared/source-kinds.js';
import { financeSources } from './source-kinds.js';
import { flowForFinanceFacts } from '../../flow/server/index.js';
import { operationsForFinanceFacts } from '../../operations/server/index.js';
import type { SourceRef, SourceStatus } from './sockets/finance-facts.js';

const sourceKinds = new Map<FlowKind, Exclude<FinanceSourceKind, 'stock'>>([
  ['arrival', financeSources.arrival], ['delivery', financeSources.delivery], ['production', financeSources.production],
]);
const sourceStatuses = new Map<DocumentHead['status'], SourceStatus>([
  [flowStatus.confirmed, 'confirmed'], [flowStatus.reversed, 'reversed'],
]);
const documentKinds = [...sourceKinds.keys()];
const documentStatuses = [...sourceStatuses.keys()];
type DocumentHead = ReturnType<typeof flowForFinanceFacts.documentHeads>[number];

function documentHead(row: DocumentHead) {
  const kind = sourceKinds.get(row.kind);
  const status = sourceStatuses.get(row.status);
  if (!kind || !status) throw new Error(`来源单据 ${row.id} 的种类或状态不符合财务取数范围`);
  return { kind, id: row.id, version: row.version, status, date: row.date };
}

function adjustmentHead(row: ReturnType<typeof operationsForFinanceFacts.adjustmentHeads>[number]) {
  return { kind: financeSources.stock, id: row.id, version: row.version, status: 'confirmed' as const, date: row.date };
}

const refKey = (ref: SourceRef) => ref.kind + ':' + ref.id;
const isAdjustment = (ref: SourceRef) => ref.kind === financeSources.stock;

/**
 * 先按原顺序交单据，最后交按登记顺序排列的盘点流水。表头扫描不读原文。
 * 给了 only 只交这几条来源（各主人按编号找，先后和不给时一样）。
 */
/** 全部来源种类（插座 financeFacts.sources.kinds） */
export const allSourceKinds = () => financeSources.kinds;

export function heads(db: DatabaseSync, only?: readonly SourceRef[]) {
  const ids = (refs: readonly SourceRef[]) => [...new Set(refs.map((r) => r.id))];
  const documentIds = only && ids(only.filter((r) => !isAdjustment(r))),
    adjustmentIds = only && ids(only.filter(isAdjustment));
  const found = [
    ...flowForFinanceFacts.documentHeads(db, documentKinds, documentStatuses, documentIds).map(documentHead),
    ...operationsForFinanceFacts.adjustmentHeads(db, adjustmentIds).map(adjustmentHead),
  ];
  if (!only) return found;
  const wanted = new Set(only.map(refKey));
  return found.filter((head) => wanted.has(refKey(head)));
}

/**
 * 这条连接在游标（基础的 changeTrail）以后改过的来源：单据只知道编号，三种单据来源各交一条；盘点流水按编号。
 * 单据、盘点流水有一家这条连接没装上记号就是 null（调用方全量对照）。
 */
export function changes(db: DatabaseSync, cursor: number): SourceRef[] | null {
  const documents = flowForFinanceFacts.changedDocuments(db, cursor),
    adjustments = operationsForFinanceFacts.changedAdjustments(db, cursor);
  if (!documents || !adjustments) return null;
  return [
    ...documents.flatMap((id) => [...sourceKinds.values()].map((kind) => ({ kind, id }))),
    ...adjustments.map((id) => ({ kind: financeSources.stock, id })),
  ];
}

/** 每个有引用的模块只读一批。单据内容仍由补扫逐张解析。 */
export function texts(db: DatabaseSync, refs: readonly SourceRef[]) {
  const documents: { kind: FlowKind; id: string }[] = [];
  const adjustments: string[] = [];
  for (const { kind, id } of refs) {
    if (kind === financeSources.stock) adjustments.push(id);
    else {
      const match = documentKinds.find((k) => sourceKinds.get(k) === kind);
      if (match) documents.push({ kind: match, id });
    }
  }
  const documentTexts = documents.length ? flowForFinanceFacts.documentTexts(db, documents, documentStatuses).map((row) => ({
    ...documentHead(row), number: row.number, at: row.at, text: row.text,
  })) : [];
  const adjustmentTexts = adjustments.length ? operationsForFinanceFacts.adjustmentTexts(db, adjustments).map((row) => ({
    ...adjustmentHead(row), number: row.number, at: row.at, text: row.text,
  })) : [];
  return [...documentTexts, ...adjustmentTexts];
}
