import type { SubmitValues } from './form-values';

/*
 * 通用表单窗口交给 submit 的值（SubmitValues：文字、数、真假）取成接口正文要的类型：
 * 下拉选出来的取值、必选的下拉、必填的文字和数、选填的文字和数。表单已经要求填了，没填上时说清楚缺什么，不发出去。
 * 金额（分）、编号这类数在 convertValues 里已经换成数，这里只按类型取，不再转换。
 */

/** 下拉的一个选项：取值、给人看的字 */
export type Option<T extends string> = readonly [T, string];
type Value = SubmitValues[string];

/** 下拉选出来的值：是选项之一就是它，没选是 undefined */
export const optionOf = <T extends string>(value: Value, options: readonly Option<T>[]) =>
  options.find(([key]) => key === value)?.[0];

/** 必选的取值：是 values 之一就是它（下拉选项的叫法另有一份、取值清单在共用代码里时用） */
export function oneOf<T extends string>(value: Value, values: readonly T[], label: string): T {
  const found = values.find((v) => v === value);
  if (found === undefined) throw new Error('请选择' + label + '。');
  return found;
}

/** 必选的下拉 */
export const chosen = <T extends string>(value: Value, options: readonly Option<T>[], label: string): T =>
  oneOf(value, options.map(([key]) => key), label);

/** 必填的文字（日期、摘要、原因这类） */
export function filled(value: Value, label: string) {
  if (typeof value !== 'string' || !value) throw new Error('请填写' + label + '。');
  return value;
}

/** 必填的数（金额的分、编号） */
export function numbered(value: Value, label: string) {
  if (typeof value !== 'number') throw new Error('请填写' + label + '。');
  return value;
}

/** 选填的文字：没填是 undefined */
export const optionalText = (value: Value) => (typeof value === 'string' && value ? value : undefined);

/** 选填的数：没填是 undefined */
export const optionalNumber = (value: Value) => (typeof value === 'number' ? value : undefined);
