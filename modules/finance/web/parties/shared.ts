/* 应收应付页各页签共用的名称。 */
import { financeRecordText, recordText } from '../../shared/index';
import type { ObligationRow } from './parties-api';

export type Kind = 'receivable' | 'payable';
/** 往来行上的 kind 是库里的文字（建表约束只有 receivable、payable），也按这个写 */
export const kindWord = (kind: Kind | string) => (kind === 'receivable' ? '应收' : '应付');
/** 手工新建的往来的叫法：“手工应收”“手工应付” */
export const manualWord = (kind: Kind | string) => '手工' + kindWord(kind);
export const advanceWord = (kind: Kind) => (kind === 'receivable' ? '预收款' : '预付款');
export const partyKindOf = (k: Kind) => (k === 'receivable' ? 'customer' : 'supplier');
/** 账期那几列（账期表、按单位的应收应付；没设账期的单位都是空的） */
type TermColumns = {
  term_type: string | null;
  term_days: number | null;
  term_months: number | null;
  payment_day: number | null;
  cutoff_day: number | null;
};
export const describeTerm = (r: TermColumns) =>
  r.term_type === 'monthly'
    ? '压 ' + r.term_months + ' 个月，每月 ' + r.payment_day + ' 号付' + (r.cutoff_day ? '，' + r.cutoff_day + ' 号截止' : '')
    : r.term_type === 'days'
      ? Number(r.term_days) > 0
        ? '压 ' + r.term_days + ' 天'
        : '当天到期（压 0 天）'
      : '没有账期';
/**
 * 往来来自哪里：送货、到货的写单号；没有单号的照叫法词表写“叫法 月-日 金额”，叫法按服务端给的 record_kind——
 * 压款利息“压款利息 11-30 0.10”（和月度台账、凭证来源同一种写法）、期初往来“期初往来 01-01 500.00”，
 * 手工新建的“手工应收 11-12 500.00”“手工应付 …”。同一单位的几笔没单号的往来靠日期和金额分得清。
 */
export const obligationSource = (
  r: Pick<ObligationRow, 'source_number' | 'record_kind' | 'kind' | 'date' | 'amount_cents'>,
): string => {
  if (r.source_number) return r.source_number;
  if (r.record_kind === 'interest') return financeRecordText('interest', r.date, r.amount_cents);
  const name = r.record_kind === 'opening' ? '期初往来' : manualWord(r.kind);
  return recordText(name, r.date, r.amount_cents);
};
