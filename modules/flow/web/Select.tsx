import { Combobox } from '../../core/web/index';
import { FormField } from '../../core/web/index';

/** 下拉里的一项：按编号选，显示 label（没有就用名称、单号），hint 是小字说明 */
type SelectOption = {
  id: number;
  label?: string | null;
  name?: string | null;
  number?: string | null;
  hint?: string;
};

/** 单据编辑窗里的可搜索下拉。标签末尾的“ *”会转成必填标记。 */
export default function Select({
  label,
  value,
  onChange,
  options,
  empty = '请选择',
  required,
  hint,
  span,
  onSearch,
}: {
  label: string;
  /** 选中的编号；没选是 null 或没有 */
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  options: readonly SelectOption[];
  empty?: string;
  required?: boolean;
  hint?: string;
  span?: 1 | 2 | 3 | 'full';
  /** 选项只有一部分（没办完的）时：输入框里打的字交给它，到服务端按单号搜，搜到的由调用方并进 options */
  onSearch?: (text: string) => void;
}) {
  const star = /\s*\*$/.test(label),
    text = label.replace(/\s*\*$/, '');
  const box = (
    <Combobox
      ariaLabel={text}
      placeholder={empty}
      value={value === null || value === undefined ? '' : String(value)}
      onChange={(v) => onChange(v ? Number(v) : null)}
      options={[
        { value: '', label: empty },
        ...options.map((o) => ({
          value: String(o.id),
          label: String(o.label || o.name || o.number),
          hint: o.hint,
        })),
      ]}
    />
  );
  return (
    <FormField label={text} required={required ?? star} hint={hint} span={span}>
      {onSearch ? (
        // 公共的可搜索下拉不交出打的字：在外面一层接住输入框冒上来的输入事件
        <div
          onChange={(e) => {
            if (e.target instanceof HTMLInputElement) onSearch(e.target.value);
          }}
        >
          {box}
        </div>
      ) : (
        box
      )}
    </FormField>
  );
}
