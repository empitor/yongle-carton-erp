import { type Tone, statusTone } from '../../core/web/index';

const tones: Readonly<Record<string, Tone>> = { '已更正': 'neutral', '已归档': 'neutral', '已取消': 'warning', '已撤销': 'danger', '已冲销': 'danger', '已作废': 'danger', '已完成': 'success', '已完工': 'success', '已入库': 'success', '已送达': 'success', '待送货': 'info', '待入库': 'info', '待生产': 'info' };

export const flowStatusTone = (status: string | null | undefined) => statusTone(status, tones);
