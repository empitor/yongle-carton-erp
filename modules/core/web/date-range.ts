import { monthsBefore, today, type DatePreset } from '../shared/index';

/** 日期筛选的预设范围：最近 1、2、3 个自然月（到 date，默认今天）；全部、自定义的起止是空的（只有页面的日期筛选用） */
export function presetRange(preset: DatePreset, date = today()) {
  return ['1', '2', '3'].includes(preset)
    ? { start: monthsBefore(date, Number(preset)), end: date }
    : { start: '', end: '' };
}
