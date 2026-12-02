import { financeFingerprint, financeSourceSchemas, flowDocumentSchema, toFinanceSource, type FinanceSource } from '../../flow/shared/index.js';
import { financeSources, type FinanceSourceKind } from '../shared/index.js';
import { parseStoredJson } from '../../core/server/index.js';

/** 解析成财务快照用的内容和计算指纹用的投影。坏原文交给调用方逐张处理。 */
export function read(source: { kind: FinanceSourceKind; id: string; number: string | null; text: string }): {
  doc: FinanceSource; counted: unknown;
} {
  const where = `flow_documents.document（单据 ${source.id}，单号 ${source.number ?? '—'}）`;
  switch (source.kind) {
    case financeSources.delivery: {
      const { kind: _kind, ...content } = parseStoredJson(flowDocumentSchema('delivery'), source.text, where);
      return { doc: toFinanceSource(financeSources.delivery, content), counted: financeFingerprint(financeSources.delivery, content) };
    }
    case financeSources.arrival: {
      const { kind: _kind, ...content } = parseStoredJson(flowDocumentSchema('arrival'), source.text, where);
      return { doc: toFinanceSource(financeSources.arrival, content), counted: financeFingerprint(financeSources.arrival, content) };
    }
    case financeSources.production: {
      const { kind: _kind, ...content } = parseStoredJson(flowDocumentSchema('production'), source.text, where);
      return { doc: toFinanceSource(financeSources.production, content), counted: financeFingerprint(financeSources.production, content) };
    }
    case financeSources.stock: {
      const content = parseStoredJson(financeSourceSchemas.stock, source.text, `盘点流水 ${source.id} 拼出的来源内容`);
      return { doc: content, counted: financeFingerprint(financeSources.stock, content) };
    }
  }
}
