import { useEffect } from 'react';
import { emit } from './events';
/** 告诉助手当前打开的是哪条记录，和原来的详情一样只发上下文，不做别的。 */
export function useRecordContext(module: string, id: number, label: string) {
  useEffect(() => {
    emit('erp-ai-record-context', { module, id, label });
  }, [module, id, label]);
}
