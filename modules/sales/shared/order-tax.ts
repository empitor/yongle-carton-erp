import { shownTaxRate } from '../../core/shared/index.js';
import { hasUnrecognizedTax, taxTextHelpers } from './tax-text.js';

/*
 * 订单和订单明细的税费原件写法给人看、抄进送货单。taxText 的拆法（“口径：…”那一行起是口径原话）
 * 在 tax-text.ts。
 */
type Text = string | null | undefined;
/** 现在填的税率（页面里是文字，空着是空串） */
type Filled = number | string | null | undefined;
const { rateText, unrecognizedRate, unrecognizedMode } = taxTextHelpers;

/** 没认出来的那项、原件写的是什么；能改的地方（编辑窗、识别结果）再接一句叫人填，只读的地方就到这为止 */
const rateUnread = (raw: string) => `税率没认出来，原件写的是“${raw}”`;
/** 含税口径没认出来时的说法（编辑窗那句在 modules/sales/web/order-tax-hint.ts 的 orderTaxModeHint，接一句叫人选） */
export const modeUnread = (raw: string) => `含税口径没认出来，原件写的是“${raw}”`;

/**
 * 税率格下面的一句（编辑窗；识别结果的税率也用它），只说原话里税率那段：没认出来时叫人填，
 * 认得出就列出税率那段原话，没有税率那段不写。口径那段只在含税口径格说（modules/sales/web/order-tax-hint.ts 的 orderTaxModeHint）。
 */
export function orderTaxRateHint(text: Text, rate?: Filled) {
  const raw = rateText(text),
    bad = unrecognizedRate(text, rate);
  if (bad) return rateUnread(bad) + '，请选择或填写税率。';
  return raw ? `原件写法：${raw}` : '';
}

/**
 * 一行写完的税费原件写法（订单详情、卡片、修改历史，都是只读的）：没认出来的几项各说一句是什么，不叫人去选；
 * 都认得出就原样列出。rate、mode 同上。
 */
export function orderTaxOriginal(text: Text, rate?: Filled, mode?: Text) {
  if (!text?.trim()) return '';
  const badRate = unrecognizedRate(text, rate),
    badMode = unrecognizedMode(text, mode);
  const notes = [badRate && rateUnread(badRate) + '。', badMode && modeUnread(badMode) + '。'];
  return notes.filter(Boolean).join('') || `原件写法：${text}`;
}

/** 订单税费：规范税率、含税口径和原件写法。 */
function orderTaxText({ taxRate, taxMode, taxText }: {
  taxRate?: number | null;
  taxMode?: string | null;
  taxText?: string | null;
}) {
  const rateAndMode = [shownTaxRate(taxRate), taxMode].filter(Boolean).join(' ');
  return [rateAndMode, orderTaxOriginal(taxText, taxRate, taxMode)].filter(Boolean).join(' · ') || '未明确';
}

/** 给人看的税费写法；hasUnrecognizedTax 是税率或口径有没有没认出来（业务总览的修改历史按它决定要不要说原件写法） */
export const salesTaxRead = { orderTaxOriginal, orderTaxText, hasUnrecognizedTax };
