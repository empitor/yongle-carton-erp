import { useId } from 'react';
import type { AuxiliaryKind } from '../../shared/finance';
import { auxiliaryInputNames, auxiliaryNames } from '../../shared/labels';
import { PartyField } from '../fields';
import { useEmployees } from '../fin-api';

/*
 * 按辅助核算记的科目写明是谁：凭证窗的分录（VoucherEntryRow.tsx）和启用期初表（enable.tsx）共用。
 * 客户、供应商从档案选；员工填工号和姓名，部门、项目填编号和名称（见 modules/finance/shared/labels.ts 的 auxiliaryInputNames），两格都要填。
 * 员工的工号从已知员工（期初、凭证、报销、工资里出现过的）给下拉提示，选了或填的工号对上一位已知员工就带出姓名；
 * 新员工照样手填（所以用输入框自带的提示列表，不用只能从选项里选的 Combobox）。
 */

/** 辅助项的两个值：选的单位或填的工号（编号），和名称 */
export type AuxiliaryValue = { auxId: string; auxName: string };

/** 这种辅助没填全时怎么说：“要填员工工号和姓名”“要选客户” */
export function auxiliaryRequired(kind: AuxiliaryKind) {
  const fields = auxiliaryInputNames[kind];
  return fields ? '要填' + auxiliaryNames[kind] + fields.join('和') : '要选' + auxiliaryNames[kind];
}

/** 工号对上的已知员工的姓名：只有一种写法时才带出（同一工号记过两种姓名的不猜） */
function knownName(employees: { id: string; name: string }[], id: string) {
  const names = employees.filter((e) => e.id === id.trim());
  return names.length === 1 ? names[0].name : null;
}

/** 辅助项输入。读屏名是 at（如“第 2 行”）加叫法：“第 2 行客户”“第 2 行员工工号” */
export function AuxiliaryInput({
  kind,
  value,
  at,
  onChange,
}: {
  kind: AuxiliaryKind;
  value: AuxiliaryValue;
  at: string;
  onChange: (patch: Partial<AuxiliaryValue>) => void;
}) {
  const employees = useEmployees(kind === 'employee'),
    listId = useId();
  const word = auxiliaryNames[kind];
  if (kind === 'customer' || kind === 'supplier')
    return (
      <PartyField
        kind={kind}
        label={at + word}
        placeholder={'选择' + word}
        value={value.auxId}
        onChange={(v, name) => onChange({ auxId: v, auxName: name })}
      />
    );
  const [idName, nameName] = auxiliaryInputNames[kind];
  const hinted = kind === 'employee' && employees.length > 0;
  return (
    <div className="fb-aux-pair">
      <input
        aria-label={at + word + idName}
        placeholder={idName}
        value={value.auxId}
        list={hinted ? listId : undefined}
        autoComplete="off"
        onChange={(e) => {
          const name = hinted ? knownName(employees, e.target.value) : null;
          onChange(name === null ? { auxId: e.target.value } : { auxId: e.target.value, auxName: name });
        }}
      />
      {hinted && (
        <datalist id={listId}>
          {employees.map((e) => (
            <option key={e.id + '\n' + e.name} value={e.id} label={e.name} />
          ))}
        </datalist>
      )}
      <input
        aria-label={at + word + nameName}
        placeholder={nameName}
        value={value.auxName}
        onChange={(e) => onChange({ auxName: e.target.value })}
      />
    </div>
  );
}
