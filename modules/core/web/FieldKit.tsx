import type { ReactNode } from 'react';
import { FormField } from './Editor';
export { default as TaxModeSelect } from './TaxModeSelect';

/*
 * 按字段描述画编辑窗的一格：财务的通用表单窗口（按字段表）和数据管理（按键名猜）共用。
 * 这里只画通用的下拉、多行框和各种输入框，值一律按框里的文字进出，转成金额、编号、空值由调用方做；
 * 业务自己的控件（选往来单位、科目、关联记录这类）由调用方画好、经 Cell 的 control 放进来，这里只包标签和说明。
 * 另放全站标准字段的下拉：含税口径 TaxModeSelect（口径定义在 modules/core/shared/tax-rate.ts 的 taxModes），订单编辑窗、导入核对共用。
 * 分节、勾选项各处样子不同，留在调用方。
 */

/** 通用控件的种类：多行框、下拉，其余是输入框的 type */
export type Kind = 'text' | 'number' | 'date' | 'month' | 'time' | 'textarea' | 'select';

/** 一项字段描述 */
export type Spec = {
  label: ReactNode;
  /** 不写是文字框 */
  kind?: Kind;
  required?: boolean;
  /** 框下面的一句说明；改不了的写原因 */
  hint?: ReactNode;
  /** 填得不对的原因：代替说明写在框下面并标红，控件标 aria-invalid */
  error?: ReactNode;
  /** 在这一节里占几列，'full' 占满一行 */
  span?: 1 | 2 | 3 | 'full';
  disabled?: boolean;
  placeholder?: string;
  /** 读屏名：要和标签不一样、或控件不在标签里时写 */
  ariaLabel?: string;
  /** 下拉的选项：[存的值, 显示的字] */
  options?: readonly (readonly [string, string])[];
  /** 下拉最前面空值那一项的字（“未选择”“请选择”“未填写”）；不写没有空项 */
  blank?: string;
  /** 多行框几行 */
  rows?: number;
  /** 输入框的手机键盘、上下限、步长 */
  inputMode?: 'decimal' | 'numeric';
  min?: number;
  max?: number;
  step?: number | 'any';
};

type Value = { value: string; onChange: (text: string) => void };

/** 一个通用控件：按 kind 画下拉、多行框或输入框 */
export function Control({ spec, value, onChange }: { spec: Spec } & Value) {
  const common = {
    required: spec.required,
    disabled: spec.disabled,
    'aria-label': spec.ariaLabel,
    'aria-invalid': spec.error ? true : undefined,
    value,
  };
  if (spec.kind === 'select')
    return (
      <select {...common} onChange={(e) => onChange(e.currentTarget.value)}>
        {spec.blank !== undefined && <option value="">{spec.blank}</option>}
        {spec.options?.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    );
  if (spec.kind === 'textarea')
    return (
      <textarea
        {...common}
        rows={spec.rows}
        placeholder={spec.placeholder}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
    );
  return (
    <input
      {...common}
      type={spec.kind ?? 'text'}
      inputMode={spec.inputMode}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      placeholder={spec.placeholder}
      onChange={(e) => onChange(e.currentTarget.value)}
    />
  );
}

/**
 * 一格：标签（必填带星号）、控件、说明或出错，外层是 FormField。
 * 给 value、onChange 画通用控件；给 control 放调用方画好的控件（值由它自己管，spec 只用标签、必填、说明、出错、占几列）。
 */
export function Cell(props: { spec: Spec } & (Value | { control: ReactNode })) {
  const { spec } = props;
  return (
    <FormField label={spec.label} required={spec.required} hint={spec.hint} error={spec.error} span={spec.span}>
      {'control' in props ? props.control : <Control spec={spec} value={props.value} onChange={props.onChange} />}
    </FormField>
  );
}
