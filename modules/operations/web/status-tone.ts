import { type Tone, statusTone } from '../../core/web/index';

const tones: Readonly<Record<string, Tone>> = { '待订货': 'neutral', '已取消': 'warning', '全部到货': 'success', '已到齐': 'success', '待到货': 'info' };

export const operationsStatusTone = (status: string | null | undefined) => statusTone(status, tones);
