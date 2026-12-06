import { useSlots } from '../../core/web/index';
import type { AssistantSlots } from './sockets/assistant-slots';

/** 订单任务卡明细单价的写法（识别导入给，形状见 sockets/assistant-slots.ts，装配 src/slots.ts 填）；没装上直接报错，不另写一套 */
export function useLinePrice(): AssistantSlots['linePrice'] {
  const linePrice: AssistantSlots['linePrice'] | undefined = useSlots().linePrice;
  if (!linePrice) throw new Error('识别导入的单价写法没有装上，请刷新页面后重试。');
  return linePrice;
}
