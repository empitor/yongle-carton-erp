// 基础只提供栏目查找。字段、记录种类和界面文字由各模块登记。
declare global {
  interface ErpFieldDefinitions {}
}

type FieldKey = keyof ErpFieldDefinitions;
type Field = { label: string; short?: string; unit?: '元' | '分' | 'm²' | '%' };
type FieldPlace = { record?: string; parent?: string };
type FieldLabels = Partial<Record<FieldKey, Field>>;
type FieldRecord = { fields?: FieldLabels; lines?: FieldLabels };
type Registration = {
  fields: Record<string, Field>;
  records: Record<string, FieldRecord>;
  nested?: Record<string, Field>;
};

const fields = new Map<string, Field>();
const records = new Map<string, FieldRecord>();
const nested = new Map<string, Field>();

function add<T>(target: Map<string, T>, entries: Record<string, T>) {
  for (const [key, spec] of Object.entries(entries)) {
    if (target.has(key)) throw new Error('栏目叫法重复登记：' + key);
    target.set(key, spec);
  }
}

function register(source: Registration) {
  add(fields, source.fields);
  add(records, source.records);
  if (source.nested) add(nested, source.nested);
}

function fieldAt(key: string, { record, parent = '' }: FieldPlace = {}) {
  const scope = record ? records.get(record) : undefined;
  const contextual: Record<string, Field | undefined> | undefined =
    parent === 'lines' ? scope?.lines : !parent ? scope?.fields : undefined;
  return nested.get(parent + '.' + key) ??
    (contextual && Object.hasOwn(contextual, key) ? contextual[key] : undefined) ??
    fields.get(key);
}

export const fieldName = (key: string, place?: FieldPlace) => fieldAt(key, place)?.label;
const unitLabel = (label: string, unit?: string) => (unit ? label + '（' + unit + '）' : label);

export function fieldTitle(key: string, place?: FieldPlace) {
  const field = fieldAt(key, place);
  return field && unitLabel(field.label, field.unit);
}

function requiredField(key: FieldKey, place?: FieldPlace) {
  const field = fieldAt(key, place);
  if (!field) throw new Error('栏目叫法尚未登记：' + key);
  return field;
}

export const fieldRegistry = {
  register,
  name: fieldName,
  label: (key: FieldKey, place?: FieldPlace) => requiredField(key, place).label,
  short(key: FieldKey, place?: FieldPlace) {
    const field = requiredField(key, place);
    return field.short ?? field.label;
  },
  unitLabel,
  hasRecord: (record: string) => records.has(record),
};
