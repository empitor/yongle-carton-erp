import { TAX_MODE_NOTE as MODE_NOTE } from '../../core/shared/index.js';
import { taxTextHelpers } from '../shared/tax-text.js';

// 送货单抄订单税费的写法（单据流转经插座 salesForFlow 用）；原件写法给人看的提示在 modules/sales/shared/order-tax.ts。
const { modeText, unrecognizedRate, documentRate } = taxTextHelpers;

/**
 * 送货单抄订单（或订单明细）这一层的税费，没有的项不写（送货按明细、整单的顺序各取第一个有的）：
 * - 税率：规范税率照 documentRate 写；空着只抄认不出的税率原话。
 * - 含税口径：规范口径照抄；空着、原话里有“口径：…”的，连“口径：”一起抄（哪怕后面写的是“含税”），
 *   财务一律认不出、记“资料待补”，等人在下拉里选；不退到整单或往来单位的默认。
 */
export function orderTaxSnapshot(tax: { taxRate?: number | null; taxMode?: string | null; taxText?: string | null }) {
  const note = modeText(tax.taxText);
  return {
    taxRate: tax.taxRate == null ? unrecognizedRate(tax.taxText, null) || undefined : documentRate(tax.taxRate),
    taxMode: tax.taxMode || (note ? MODE_NOTE + note : undefined),
  };
}
