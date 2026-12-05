import { useState, type ReactNode } from 'react';
import { FieldKit, FormMessage, FormSection } from '../../core/web/index';
import {
  convertValues,
  fieldText,
  groupFields,
  initialValues,
  type Field,
  type FormDialogSection,
  type FormValues,
  type SubmitValues,
} from './form-values';
import { EditorShell } from './editor';
import {
  AccountInput,
  CashAccountSelect,
  FinCheck,
  ObligationSelect,
  PartyField,
  UnitInput,
  cashFlowItems,
} from './fields';

/*
 * 通用表单窗口：按字段表生成编辑窗，按业务问题分节，底部固定一排按钮。
 * 一格和通用控件（下拉、多行框、输入框）用基础的 FieldKit（数据管理编辑窗也用它），这里只写字段表怎么对过去和财务自己的控件。
 */

/** 金额字段的标签照栏目写“金额（元）”；窗口里单位“元”放在输入框后面，标签上不再重复。 */
const moneyLabel = (label: string) => label.replace(/（元）$/, '');

/** 用通用控件的字段：日期、月份、整数、长文本、下拉；没写类型的和文字是文字框 */
const kinds: Partial<Record<NonNullable<Field['type']>, FieldKit.Kind>> = {
  date: 'date',
  month: 'month',
  int: 'number',
  textarea: 'textarea',
  select: 'select',
  'cash-flow': 'select',
};
/** 现金流量项目列报表模板里的项目 */
const cashFlowOptions = cashFlowItems.map((item) => [item, item] as const);

/** 字段 → 通用的一格：下拉选填的多一个“未选择”，现金流量项目总有“请选择”；长文本三行、和 wide 的一样占满一行 */
function specOf(f: Field): FieldKit.Spec {
  const cashFlow = f.type === 'cash-flow';
  return {
    label: f.type === 'money' ? moneyLabel(f.label) : f.label,
    kind: kinds[f.type ?? 'text'],
    required: f.required,
    hint: f.hint,
    span: f.span ?? (f.wide || f.type === 'textarea' ? 'full' : 1),
    placeholder: f.placeholder,
    options: cashFlow ? cashFlowOptions : f.options,
    blank: cashFlow ? '请选择' : f.required ? undefined : '未选择',
    rows: f.type === 'textarea' ? 3 : undefined,
  };
}

/** 选单位的字段是客户还是供应商：可以按表单里别的值定，没写是客户 */
const partyKindOf = (f: Field, values: FormValues) =>
  typeof f.partyKind === 'function' ? f.partyKind(values) : f.partyKind || 'customer';

/** 财务自己的控件：单位、科目、资金账户、往来单、带“元”的金额；用通用控件的返回 undefined */
function ownControl(f: Field, values: FormValues, value: string, onChange: (v: string) => void) {
  const common = { label: f.label, required: f.required, value, onChange };
  switch (f.type) {
    case 'party':
      return <PartyField {...common} kind={partyKindOf(f, values)} />;
    case 'account':
      return <AccountInput {...common} />;
    case 'cash-account':
      return <CashAccountSelect {...common} />;
    case 'obligation':
      return <ObligationSelect {...common} kind={f.obligation.kind} partyId={f.obligation.partyId} />;
    case 'money':
      return (
        <UnitInput
          unit="元"
          inputMode="decimal"
          required={f.required}
          placeholder={f.placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    // 勾选项在外面画成 FinCheck，走不到这里；别的用通用控件
    case 'check':
    case 'select':
    case 'cash-flow':
    case 'textarea':
    case 'text':
    case 'date':
    case 'month':
    case 'int':
    case undefined:
      return undefined;
  }
}

/** 一个字段的一格：字段自带的控件、财务自己的控件或通用控件，标签、说明、占几列都按 specOf */
function FieldCell({ f, values, set }: { f: Field; values: FormValues; set: (name: string, v: string) => void }) {
  if (f.render) return <FieldKit.Cell spec={specOf(f)} control={f.render()} />;
  const value = fieldText(values[f.name]);
  const onChange = (v: string) => set(f.name, v);
  const control = ownControl(f, values, value, onChange);
  return control === undefined ? (
    <FieldKit.Cell spec={specOf(f)} value={value} onChange={onChange} />
  ) : (
    <FieldKit.Cell spec={specOf(f)} control={control} />
  );
}

export function FormDialog({
  title,
  intro,
  fields,
  initial = {},
  submitLabel = '保存',
  submit,
  close,
  danger,
  children,
  size,
  subtitle,
  note,
  columns = 2,
  sections,
  leading,
  notice,
}: {
  title: string;
  /** 必须让人知道的一句规则，显示在窗口顶部的提示条里 */
  intro?: ReactNode;
  fields: readonly Field[];
  initial?: FormValues;
  submitLabel?: string;
  /** 收到已转换的值：金额为分，整数和单位 ID 为数字，空值已去掉。 */
  submit: (values: SubmitValues) => Promise<unknown>;
  close: () => void;
  danger?: boolean;
  /** 放在各节字段后面的内容，例如上传文件、明细表 */
  children?: ReactNode;
  /** 窗口宽度：sm 480、md 640、lg 880、xl 1120；不写按字段多少自动选 */
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** 标题下一行的上下文，例如“虚构客户 · 1,000.00 元” */
  subtitle?: ReactNode;
  /** 底部按钮左边的一句话，例如“保存后待确认，确认才入账。” */
  note?: ReactNode;
  /** 每节默认几列 */
  columns?: 1 | 2 | 3 | 4;
  /** 节的顺序、列数和一句说明；不写就按字段出现的顺序分节 */
  sections?: FormDialogSection[];
  /** 放在各节字段前面的内容，例如要先选的文件、预览表 */
  leading?: ReactNode;
  /** 成功后关窗，在页面底部提示这句话 */
  notice?: string;
}) {
  const [values, setValues] = useState<FormValues>(() => initialValues(fields, initial));
  const set = (name: string, v: string | boolean) => setValues((s) => ({ ...s, [name]: v }));
  const groups = groupFields(fields, sections, values);
  const width = size ?? (children || leading ? 'lg' : fields.length <= 3 ? 'sm' : 'md');
  return (
    <EditorShell
      title={title}
      subtitle={subtitle}
      size={width}
      close={close}
      danger={danger}
      note={note}
      submitLabel={submitLabel}
      submit={async () => {
        await submit(convertValues(fields, values));
        return notice;
      }}
    >
      {intro && <FormMessage tone={danger ? 'warning' : 'info'}>{intro}</FormMessage>}
      {leading}
      {groups.map((g, i) => (
        <FormSection
          key={g.title ?? '#' + i}
          title={g.title}
          hint={g.meta?.hint}
          columns={g.meta?.columns ?? (width === 'sm' && g.fields.length < 2 ? 1 : columns)}
        >
          {g.fields.map((f) =>
            f.type === 'check' ? (
              <FinCheck
                key={f.name}
                label={f.label}
                hint={f.hint}
                span={f.span ?? 'full'}
                checked={!!values[f.name]}
                onChange={(v) => set(f.name, v)}
              />
            ) : (
              <FieldCell key={f.name} f={f} values={values} set={set} />
            ),
          )}
        </FormSection>
      ))}
      {children}
    </EditorShell>
  );
}
