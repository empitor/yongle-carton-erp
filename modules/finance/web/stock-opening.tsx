import { pageHref, pageTitle } from '../../core/shared/index';
import { toCents, yuan } from '../../core/web/index';
import type { FinData } from './fin-api';
import { costsTabNames } from './costs/costs-tabs';

/*
 * 存货期初和总账对不对得上（GET /finance/opening/stock-check）：结账清单（只在启用月）、财务设置-基本页、
 * 计算成本窗口的期初表都用这里的说法。只提示，不拦。
 */

type Check = FinData<'GET /finance/opening/stock-check'>;
type Row = Check['rows'][number];

/** 存货科目的叫法：“原材料（1403）” */
export const stockOpeningLabel = (r: Row) => r.name + '（' + r.account + '）';
/** 两边的数：“总账期初 X，成本期初 Y，差 Z”；启用月还没算成本只写总账一边 */
export function stockOpeningValue(r: Row) {
  const head = '总账期初 ' + yuan(r.ledger);
  if (r.costing === null) return head + '，启用月成本还没算';
  return head + '，成本期初 ' + yuan(r.costing) + (r.difference ? '，差 ' + yuan(r.difference) : '，一致');
}

/** 计算成本窗口里人填的期初金额合计（分）；有一格没填或填得不对是 null（合计显示“—”，不只算能算的几格） */
export function openingInputTotal(texts: (string | undefined)[]) {
  try {
    return texts.reduce<number>((n, t) => n + toCents(t ?? ''), 0);
  } catch {
    return null;
  }
}

/**
 * 对不上时怎么办，结账清单和设置页同一句。能算成本的人（finance:close，canRedo）按导航里的叫法说去哪个页签重做，
 * 并给链接；别人只说请财务负责人重做，不放走不通的链接。
 */
export function StockOpeningAdvice({ canRedo }: { canRedo: boolean }) {
  const redo = canRedo
    ? `成本期初填错，到“${pageTitle('finance-costs')}”的“${costsTabNames.costing}”页签重做启用月成本`
    : '成本期初填错，请财务负责人重做启用月成本';
  return (
    <>
      不强制。{redo}；总账期初填错要做调整凭证（期初已锁定，这里仍按期初比，调整后差额还会显示）。
      {canRedo && (
        <a className="fb-inline-link" href={pageHref('finance-costs', { tab: 'costing' })}>
          去重做成本
        </a>
      )}
    </>
  );
}

/** 结账清单那一步：逐个存货科目列出两边，有差额时加上怎么办 */
export function StockOpeningRows({ check, canRedo }: { check: Check; canRedo: boolean }) {
  return (
    <>
      {check.rows.map((r) => (
        <small key={r.account}>
          {stockOpeningLabel(r)}：{stockOpeningValue(r)}
        </small>
      ))}
      {check.rows.some((r) => r.difference) && (
        <small>
          <StockOpeningAdvice canRedo={canRedo} />
        </small>
      )}
    </>
  );
}
