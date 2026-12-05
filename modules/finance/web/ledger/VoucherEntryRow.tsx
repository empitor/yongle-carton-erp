import { Combobox, RowDelete } from '../../../core/web/index';
import { fieldRegistry } from '../../../core/shared/index';
import { auxiliaryKinds } from '../../shared/index';
import type { FinData } from '../fin-api';
import { cashFlowItems } from '../fields';
import { AuxiliaryInput } from './AuxiliaryInput';

/* 凭证编辑窗里的一条分录：科目、辅助项（AuxiliaryInput.tsx）、摘要、借贷、现金流量。窗口在 VoucherEditor.tsx。 */

export type Line = {
  accountCode: string;
  description: string;
  debit: string;
  credit: string;
  cashFlow: string;
  auxId: string;
  auxName: string;
};
/** 能选的科目、哪些是现金银行科目（要选现金流量）、哪些要辅助核算 */
export function accountsInfo(rows: FinData<'GET /finance/accounts'>) {
  return {
    options: rows
      .filter((a) => a.leaf && a.enabled)
      .map((a) => ({ value: a.code, label: a.code + ' ' + a.name, keywords: a.name })),
    cashCodes: new Set(rows.filter((a) => a.cash_kind).map((a) => a.code)),
    auxKinds: new Map(
      rows.flatMap((a) => {
        const kind = auxiliaryKinds.find((k) => k === a.auxiliary);
        return kind ? [[a.code, kind] as const] : [];
      }),
    ),
  };
}

/** 分录表的列名：电脑上是表头（VoucherEditor.tsx），手机上表头藏起来、写在每格上面（data-label，样式在 finance-forms.css） */
export const entryHeads = {
  account: '科目',
  auxiliary: '辅助项',
  description: '摘要',
  debit: fieldRegistry.unitLabel('借方', '元'),
  credit: fieldRegistry.unitLabel('贷方', '元'),
  cashFlow: '现金流量',
};

const none = <span className="fb-muted fb-cell-text">—</span>;

/** 一条分录：科目、辅助项、摘要、借贷（填一边清另一边）、现金流量、删除（至少留两行） */
export function EntryRow({
  line: l,
  index: i,
  accounts,
  update,
  remove,
}: {
  line: Line;
  index: number;
  accounts: ReturnType<typeof accountsInfo>;
  update: (patch: Partial<Line>) => void;
  remove?: () => void;
}) {
  const { options, cashCodes, auxKinds } = accounts;
  const auxKind = auxKinds.get(l.accountCode);
  return (
    <tr>
      <td className="fb-col-account" data-label={entryHeads.account}>
        <Combobox
          ariaLabel={'第 ' + (i + 1) + ' 行科目'}
          placeholder="输入科目编号或名称"
          value={l.accountCode}
          options={options}
          onChange={(v) =>
            update(
              auxKinds.get(v) === auxKinds.get(l.accountCode)
                ? { accountCode: v }
                : { accountCode: v, auxId: '', auxName: '' },
            )
          }
        />
      </td>
      <td className="fb-col-aux" data-label={entryHeads.auxiliary}>
        {auxKind ? (
          <AuxiliaryInput kind={auxKind} value={l} at={'第 ' + (i + 1) + ' 行'} onChange={update} />
        ) : (
          none
        )}
      </td>
      <td className="fb-col-desc" data-label={entryHeads.description}>
        <input
          aria-label={'第 ' + (i + 1) + ' 行摘要'}
          value={l.description}
          onChange={(e) => update({ description: e.target.value })}
        />
      </td>
      <td className="num" data-label={entryHeads.debit}>
        <input
          aria-label={'第 ' + (i + 1) + ' 行借方'}
          inputMode="decimal"
          value={l.debit}
          onChange={(e) => update({ debit: e.target.value, credit: '' })}
        />
      </td>
      <td className="num" data-label={entryHeads.credit}>
        <input
          aria-label={'第 ' + (i + 1) + ' 行贷方'}
          inputMode="decimal"
          value={l.credit}
          onChange={(e) => update({ credit: e.target.value, debit: '' })}
        />
      </td>
      <td className="fb-col-cash" data-label={entryHeads.cashFlow}>
        {cashCodes.has(l.accountCode) ? (
          <select
            aria-label={'第 ' + (i + 1) + ' 行现金流量'}
            value={l.cashFlow}
            onChange={(e) => update({ cashFlow: e.target.value })}
          >
            <option value="">请选择</option>
            {cashFlowItems.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        ) : (
          none
        )}
      </td>
      <td>
        {remove && <RowDelete className="fb-row-delete" label={'删除第 ' + (i + 1) + ' 行'} onClick={remove} />}
      </td>
    </tr>
  );
}
