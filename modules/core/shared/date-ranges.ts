import { ISO_DATE_LENGTH, today } from './domain.js';
export const datePresets = ['1', '2', '3', 'all', 'custom'] as const;
export type DatePreset = (typeof datePresets)[number];
// 按自然月回退；月末夹取目标月最后一天，使用UTC避免本机时区/夏令时偏移。
export function monthsBefore(date: string, months: number) {
  const [year, month, day] = date.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 - months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, ISO_DATE_LENGTH);
}
export function presetRange(preset: DatePreset, date = today()) {
  return ['1', '2', '3'].includes(preset)
    ? { start: monthsBefore(date, Number(preset)), end: date }
    : { start: '', end: '' };
}
