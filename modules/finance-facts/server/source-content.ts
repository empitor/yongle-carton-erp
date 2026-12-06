import { z } from 'zod';
import { FINISHED_UNIT, RAW_UNIT, plainPrice } from '../../core/shared/index.js';
import { flowForFinanceFacts } from '../../flow/server/index.js';
import { priceText, sizeText } from '../../operations/shared/index.js';
import { financeSources } from './source-kinds.js';
import { parseStoredJson } from '../../core/server/index.js';
import type { PricedSourceKind, RawSource, SnapshotDocument, SnapshotLine } from './sockets/finance-facts.js';

/** 单据和财务之间的约定（业务管，插座 flowForFinanceFacts 的 financeContract） */
const { schemas, documentSchema, toFinanceSource, fingerprint, deliveryLineValue, arrivalLineValue } = flowForFinanceFacts.financeContract;
const { delivery, arrival, production, stock } = schemas;
const deliveryLine = delivery.shape.lines.element.shape;
const arrivalLine = arrival.shape.lines.element.shape;
/** 标注成插座的形状，和插座里同样的拼法由编译对上 */
const snapshotLine: z.ZodType<SnapshotLine> = z
  .object({ ...deliveryLine, ...arrivalLine, item: arrivalLine.item.partial() })
  .partial()
  .extend({ quantity: arrivalLine.quantity });
/** 来源快照不记种类，合并四种口径和单号；旧快照里的额外栏目读取时忽略。 */
const snapshotDocument: z.ZodType<SnapshotDocument> = z
  .object({ ...production.shape, ...stock.shape, ...arrival.shape, ...delivery.shape, number: z.string(), lines: z.array(snapshotLine) })
  .partial();

function checkSnapshotDocument(raw: unknown) {
  const checked = snapshotDocument.safeParse(raw);
  return checked.success ? { doc: checked.data } : { issues: checked.error.issues };
}

/** 解析成财务快照用的内容和计算指纹用的投影。坏原文交给调用方逐张处理。 */
function read(source: RawSource) {
  const where = `flow_documents.document（单据 ${source.id}，单号 ${source.number ?? '—'}）`;
  switch (source.kind) {
    case financeSources.delivery: {
      const { kind: _kind, ...content } = parseStoredJson(documentSchema('delivery'), source.text, where);
      return { doc: toFinanceSource(financeSources.delivery, content), counted: fingerprint(financeSources.delivery, content) };
    }
    case financeSources.arrival: {
      const { kind: _kind, ...content } = parseStoredJson(documentSchema('arrival'), source.text, where);
      return { doc: toFinanceSource(financeSources.arrival, content), counted: fingerprint(financeSources.arrival, content) };
    }
    case financeSources.production: {
      const { kind: _kind, ...content } = parseStoredJson(documentSchema('production'), source.text, where);
      return { doc: toFinanceSource(financeSources.production, content), counted: fingerprint(financeSources.production, content) };
    }
    case financeSources.stock: {
      const content = parseStoredJson(stock, source.text, `盘点流水 ${source.id} 拼出的来源内容`);
      return { doc: content, counted: fingerprint(financeSources.stock, content) };
    }
  }
}

/** 理论金额与经营概况复用单据逐行口径。 */
const lineValue = (kind: PricedSourceKind, line: SnapshotLine) =>
  kind === financeSources.delivery ? deliveryLineValue(line) : arrivalLineValue(line);

function lineDisplay(kind: PricedSourceKind, line: SnapshotLine) {
  const unit = line.unit ?? line.item?.unit ?? '';
  if (kind === financeSources.delivery) {
    const exact = line.unitPriceExact ?? line.unitPrice;
    const price = exact == null || exact === '' ? '—' : priceText(plainPrice(exact, 2), 'quantity', unit || FINISHED_UNIT);
    return { quantity: line.quantity, unit, price };
  }
  const price = line.unitPrice == null || line.unitPrice === '' ? '—' : priceText(line.unitPrice, line.priceBasis, unit || RAW_UNIT);
  return { quantity: line.stockedQuantity ?? line.quantity, unit, price };
}

function arrivalSize(line: SnapshotLine) {
  if (line.priceBasis !== 'area') return null;
  const { item } = line;
  return sizeText({
    length: item?.length ?? null,
    width: item?.width ?? null,
    height: null,
    dimensionUnit: item?.dimensionUnit ?? null,
  });
}

export const sourceContent = { read, checkSnapshotDocument, lineValue, lineDisplay, arrivalSize };
