import { taxTextHelpers } from '../../core/shared/index';
import { modeUnread } from '../shared/order-tax.js';

/**
 * 编辑窗含税口径格下面的一句（整单、明细都用）：口径没选、原话里有认不出的旧口径时说原件写的是什么、叫人选，否则没有。
 * 没认出来的说法和只读的写法同一份（modules/sales/shared/order-tax.ts）。
 */
export function orderTaxModeHint(text: string | null | undefined, mode?: string | null) {
  const bad = taxTextHelpers.unrecognizedMode(text, mode);
  return bad ? modeUnread(bad) + '，请选择含税口径。' : '';
}
