import { shownTaxRate, taxTextHelpers } from '../../core/shared/index.js';

/*
 * 订单和订单明细的税费原件写法给人看、抄进送货单。taxText 的拆法（“口径：…”那一行起是口径原话）
 * 共用 modules/core/shared/tax-rate.ts 的 taxTextHelpers。
 */
type Text = string | null | undefined;
/** 现在填的税率（页面里是文字，空着是空串） */
type Filled = number | string | null | undefined;
const { MODE_NOTE, rateText, modeText, unrecognizedRate, unrecognizedMode, documentRate } = taxTextHelpers;

/**
 * 送货单抄订单（或订单明细）这一层的税费，没有的项不写（送货按明细、整单的顺序各取第一个有的）：
 * - 税率：规范税率照 documentRate 写；空着只抄认不出的税率原话。
 * - 含税口径：规范口径照抄；空着、原话里有“口径：…”的，连“口径：”一起抄（哪怕后面写的是“含税”），
 *   财务一律认不出、记“资料待补”，等人在下拉里选；不退到整单或往来单位的默认。
 */
export function orderTaxSnapshot(tax: { taxRate?: number | null; taxMode?: string | null; taxText?: Text }) {
  const note = modeText(tax.taxText);
  return {
    taxRate: tax.taxRate == null ? unrecognizedRate(tax.taxText, null) || undefined : documentRate(tax.taxRate),
    taxMode: tax.taxMode || (note ? MODE_NOTE + note : undefined),
  };
}

/** 没认出来的那项、原件写的是什么；能改的地方（编辑窗、识别结果）再接一句叫人填，只读的地方就到这为止 */
const rateUnread = (raw: string) => `税率没认出来，原件写的是“${raw}”`;
const modeUnread = (raw: string) => `含税口径没认出来，原件写的是“${raw}”`;

/**
 * 税率格下面的一句（编辑窗；识别结果的税率也用它），只说原话里税率那段：没认出来时叫人填，
 * 认得出就列出税率那段原话，没有税率那段不写。口径那段只在含税口径格说（orderTaxModeHint）。
 */
export function orderTaxRateHint(text: Text, rate?: Filled) {
  const raw = rateText(text),
    bad = unrecognizedRate(text, rate);
  if (bad) return rateUnread(bad) + '，请选择或填写税率。';
  return raw ? `原件写法：${raw}` : '';
}

/** 编辑窗含税口径格下面的一句：口径没选、原话里有认不出的旧口径时说原件写的是什么、叫人选，否则没有 */
export function orderTaxModeHint(text: Text, mode?: Text) {
  const bad = unrecognizedMode(text, mode);
  return bad ? modeUnread(bad) + '，请选择含税口径。' : '';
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

export const salesTaxRead = { orderTaxOriginal, orderTaxText };
