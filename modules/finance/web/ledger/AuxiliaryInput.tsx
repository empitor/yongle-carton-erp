import type { AuxiliaryKind } from '../../shared/finance';
import { auxiliaryInputNames, auxiliaryNames } from '../../shared/labels';
import { PartyField } from '../fields';

/*
 * 按辅助核算记的科目写明是谁：凭证窗的分录（VoucherEntryRow.tsx）和启用期初表（enable.tsx）共用。
 * 客户、供应商从档案选；员工填工号和姓名，部门、项目填编号和名称（见 modules/finance/shared/labels.ts 的 auxiliaryInputNames），两格都要填。
 */

/** 辅助项的两个值：选的单位或填的工号（编号），和名称 */
export type AuxiliaryValue = { auxId: string; auxName: string };

/** 这种辅助没填全时怎么说：“要填员工工号和姓名”“要选客户” */
export function auxiliaryRequired(kind: AuxiliaryKind) {
  const fields = auxiliaryInputNames[kind];
  return fields ? '要填' + auxiliaryNames[kind] + fields.join('和') : '要选' + auxiliaryNames[kind];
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
  return (
    <div className="fb-aux-pair">
      <input
        aria-label={at + word + idName}
        placeholder={idName}
        value={value.auxId}
        onChange={(e) => onChange({ auxId: e.target.value })}
      />
      <input
        aria-label={at + word + nameName}
        placeholder={nameName}
        value={value.auxName}
        onChange={(e) => onChange({ auxName: e.target.value })}
      />
    </div>
  );
}
