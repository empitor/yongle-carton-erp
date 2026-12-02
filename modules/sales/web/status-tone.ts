import { type Tone, statusTone } from '../../core/web/index';

const tones: Readonly<Record<string, Tone>> = { '待确认': 'neutral', '已取消': 'warning', '已发货': 'success', '已发完': 'success', '已完成': 'success', '待发货': 'info' };

export const salesStatusTone = (status: string | null | undefined) => statusTone(status, tones);
