import { useState } from 'react';
import type { DatePreset } from '../../core/shared/index';

/**
 * 单据页、到货送货页列表的日期筛选：预设档和起止日期。地址栏带来某一天（day）的，打开时就是自选的那一天；
 * clearDates 回到“全部”，清筛选时用。
 */
export function useDateRange(day = '') {
  const [datePreset, setDatePreset] = useState<DatePreset>(day ? 'custom' : 'all'),
    [from, setFrom] = useState(day),
    [to, setTo] = useState(day);
  const clearDates = () => {
    setDatePreset('all');
    setFrom('');
    setTo('');
  };
  return { datePreset, setDatePreset, from, setFrom, to, setTo, clearDates };
}
