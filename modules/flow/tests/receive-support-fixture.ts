// 单据流转模块主人夹具：封装依赖 receiptEvents 内部查询的到货更正预览与执行辅助，由 tests/support/receive-fixture.ts 薄转发。
import { z } from 'zod';
import type { Actor, Store } from '../../core/server/index.js';
import { documentCorrections } from '../server/index.js';
import { receiptEvents } from '../server/rules/receipt-events.js';
import { arrivalCorrectionPreviewSchema } from '../shared/flow-correction.js';

/** 更正的预览、结果按单据种类收窄（planCorrection、correctDocument 按种类返回）：测试里知道更正的是哪种，对不上让测试失败 */
export function ofKind<T extends { kind: string }, K extends T['kind']>(value: T, kind: K): Extract<T, { kind: K }> {
  if (!isKind(value, kind)) throw new Error('测试数据：更正的不是' + kind);
  return value;
}
function isKind<T extends { kind: string }, K extends string>(value: T, kind: K): value is Extract<T, { kind: K }> {
  return value.kind === kind;
}

/** 到货更正的一行（arrivalCorrectionPreviewSchema 收的样子） */
type CorrectionLine = z.input<typeof arrivalCorrectionPreviewSchema>['lines'][number];

/**
 * 测试里按“要改的几行”更正一张已入库的到货单：没列的行照原数量带上，直接调 modules/flow/server/correction/arrival-correction.ts。
 * receipt 是到货单编号，或采购单上的到货记录键（flow-到货单编号）；items 每行 index 加要改的数量和验收数。
 */
type CorrectionItems = {
  /** 要改的行：index 认行，lineId 只是写测试时看得清是哪条采购明细（不交给更正） */
  items: (Partial<CorrectionLine> & { index: number; lineId?: number | null })[];
  /** 单头（expectedVersion、reason、日期等）和提交时的 requestId、previewDigest，原样交给更正 */
  [head: string]: unknown;
};

/** 采购单上的到货记录键 flow-到货单编号-采购单编号 → 到货单编号 */
function receiptArrivalId(key: string) {
  const match = /^flow-(\d+)/.exec(key);
  if (!match) throw new Error('测试数据：到货记录键不是 flow-编号：' + key);
  return Number(match[1]);
}

function correctionInput(store: Store, receipt: number | string, input: CorrectionItems) {
  const arrivalId = typeof receipt === 'number' ? receipt : receiptArrivalId(receipt);
  const { items, ...rest } = input;
  const original = receiptEvents(store, undefined, { arrivalIds: [arrivalId] })[0];
  if (!original) throw new Error('测试数据：没有到货单 ' + arrivalId);
  const lines = original.lines.map((l, index) => {
    const change = items.find((i) => i.index === index);
    if (!change) return { index, quantity: l.quantity };
    const { lineId: _lineId, ...rest } = change;
    return rest;
  });
  return { arrivalId, input: { ...rest, lines } };
}

export function previewCorrection(store: Store, receipt: number | string, input: CorrectionItems, who: Actor | null | undefined) {
  const v = correctionInput(store, receipt, input);
  return ofKind(documentCorrections.planCorrection(store, v.arrivalId, v.input, who), 'arrival');
}

export function applyCorrection(store: Store, receipt: number | string, input: CorrectionItems, who: Actor | null | undefined) {
  const v = correctionInput(store, receipt, input);
  return ofKind(documentCorrections.correctDocument(store, v.arrivalId, v.input, who), 'arrival');
}
