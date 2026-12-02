import { useEffect } from 'react';
import { emit } from './events';
/** 告诉助手当前打开的是哪条记录，和原来的详情一样只发上下文，不做别的。 */
export function useRecordContext(module: string, id: number, label: string) {
  useEffect(() => {
    emit('erp-ai-record-context', { module, id, label });
  }, [module, id, label]);
}

/** 详情里给助手认的一条：采购单用单号；供应商、库存品用名称 */
type AgentRow = { id: number; number: string } | { id: number; name: string };

/**
 * 采购单、供应商、库存品详情：告诉助手正在看哪条记录，并返回挂在正文上的记录标记。
 * 报全站的记录种类（purchases、suppliers、stock_items），助手那边换成它自己的模块名（库存品按这条是原材料还是成品分）。
 */
export function useAgentRecord(entity: string, row: AgentRow) {
  const label = 'number' in row ? row.number : row.name;
  useRecordContext(entity, row.id, label);
  return { 'data-agent-module': entity, 'data-agent-record': row.id, 'data-agent-label': label };
}
