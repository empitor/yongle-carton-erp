// 订单和订单明细的税费原话（taxText）怎么拆：前面是税率原话，“口径：…”那一行起是第 24 步记下的认不出的旧含税口径原话。
// “口径：”这个记号在基础（TAX_MODE_NOTE，财务认单据快照也用），税率怎么认用基础的 readTaxRate。
import { TAX_MODE_NOTE as MODE_NOTE, readTaxRate } from '../../core/shared/index.js';

type Text = string | null | undefined;
/** 现在填的税率（页面里是文字，空着是空串） */
type Filled = number | string | null | undefined;
/** 原话分两段：前面是税率原话，从“口径：”开头的那一行起到末尾是口径原话（原写法里带换行也整段算口径） */
function textParts(text: Text) {
  const lines = (text ?? '').split('\n'),
    at = lines.findIndex((line) => line.startsWith(MODE_NOTE));
  const cut = at < 0 ? lines.length : at;
  return { rate: lines.slice(0, cut).join('\n'), note: lines.slice(cut).join('\n') };
}
/** taxText 里的税率原话：“口径：…”前面的全文（和第 24 步一样按全文认，不只看第一行） */
const rateText = (text: Text) => textParts(text).rate.trim();
/** taxText 里第 24 步记下的认不出的旧含税口径原话；没有是空串 */
const modeText = (text: Text) => textParts(text).note.slice(MODE_NOTE.length).trim();
const unset = (value: Filled) => value == null || value === '';
/** 规范税率没填、原话里的税率又认不出：那段原话；否则空串 */
function unrecognizedRate(text: Text, rate: Filled) {
  const raw = unset(rate) ? rateText(text) : '';
  return raw && readTaxRate(raw) === null ? raw : '';
}
/** 规范口径没选、原话里有认不出的旧口径：那段原话；否则空串 */
const unrecognizedMode = (text: Text, mode: Text) => (unset(mode) ? modeText(text) : '');

/** 规范税率写进单据的样子：0 < 税率 < 1 保留 % 以区别于歧义小数，其余不带 % */
const documentRate = (rate: number) => (rate > 0 && rate < 1 ? `${rate}%` : String(rate));

/**
 * 税费原话（第 24 步定下的写法）的拆段工具合集，拆段只在这里写一份：拼税费快照、原件提示、清空税率时改原话，
 * 本文件的 hasUnrecognizedTax 也照它拆。
 */
export const taxTextHelpers = {
  textParts,
  rateText,
  modeText,
  unrecognizedRate,
  unrecognizedMode,
  documentRate,
};

/**
 * 税费要不要人核对：规范税率没填、原话里的税率认不出，或者规范口径没选、原话里有认不出的旧口径（“口径：…”）。
 * rate、mode 是现在填的税率和选的含税口径，不传当没填。
 */
export function hasUnrecognizedTax(text: Text, rate?: Filled, mode?: Text) {
  return Boolean(unrecognizedRate(text, rate) || unrecognizedMode(text, mode));
}
