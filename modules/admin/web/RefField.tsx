import { Combobox, FieldKit, loadingText } from '../../core/web/index';
import { refKind, refOptions, refPlaceholders, type FieldContext } from './field-rules';
import { textOf, type JsonObject } from './record-types';
/** 关联字段：可搜索选择器，显示名称或单号，名称后面小字带能认出来的信息 */
export default function RefField({
  field,
  title,
  value,
  line,
  update,
  disabled,
  ctx,
}: {
  field: string;
  title: string;
  value: unknown;
  /** 这一格所在的那项明细（订单明细的候选按它选的订单列） */
  line?: JsonObject;
  /** 选了：原件是它的编号（文字），别的是记录编号；选“不关联”是 null */
  update: (v: string | number | null) => void;
  disabled?: boolean;
  /** 编辑窗的上下文（正在改的那条、关联候选） */
  ctx: FieldContext;
}) {
  const kind = refKind(field);
  if (kind === 'batch')
    // 按订货单登记到货时记下的批次：只显示单号
    return (
      <input
        aria-label={'数据管理 ' + title}
        disabled
        value={textOf(ctx.record?.orderBatchNumber) || '已关联订货单'}
      />
    );
  if (kind === 'source') {
    const now = value == null ? '' : String(value);
    const name = textOf(ctx.record?.sourceFileName) || '已挂的送货单原件';
    return (
      <FieldKit.Control
        spec={{
          label: title,
          kind: 'select',
          ariaLabel: '数据管理 ' + title,
          disabled,
          blank: '不挂原件',
          options: now ? [[now, name]] : [],
        }}
        value={now}
        onChange={(text) => update(text || null)}
      />
    );
  }
  const options = refOptions(field, value, ctx, line);
  return (
    // 下拉里打的字从外面这层接住（输入事件冒泡上来）：订单、生产任务、采购明细按单号到服务端搜，搜到的并进候选；
    // display: contents 不多占版面
    <div
      style={{ display: 'contents' }}
      onInput={(e) => {
        if (kind && e.target instanceof HTMLInputElement) ctx.searchRef?.(kind, e.target.value);
      }}
    >
      <Combobox
        ariaLabel={'数据管理 ' + title}
        value={value == null ? '' : String(value)}
        options={options}
        disabled={disabled}
        placeholder={ctx.refs ? (kind && refPlaceholders[kind]) || '输入名称搜索' : loadingText()}
        onChange={(v) => update(v === '' ? null : Number(v))}
      />
    </div>
  );
}
