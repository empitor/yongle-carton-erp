// 导入预览里明细单价给人看的写法；助手的订单任务卡经插座 importWebForApp 用。
import { plainPrice, priceFromCents } from '../../core/shared/index';

/**
 * 导入预览里明细单价给人看的写法（AI 导入页、助手的订单任务卡共用）：有精确单价按全站单价写法（plainPrice），
 * 只有分的按分换成元，都没有写“待定”。
 */
export function linePrice(line: { unitPriceExact?: string | null; unitPriceCents?: number | null }) {
  if (line.unitPriceExact != null) return plainPrice(line.unitPriceExact);
  const cents = line.unitPriceCents;
  if (typeof cents === 'number' && Number.isSafeInteger(cents)) return plainPrice(priceFromCents(cents));
  return '待定';
}
