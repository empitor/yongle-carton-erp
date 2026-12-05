import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { FormSection, RowDelete } from '../../../core/web/index';
import { UnitInput } from '../fields';
import { num, optionOf, type Discount, type Installment } from './terms-form';

/* 账期窗口里两节可增删的明细：现结优惠、分期。 */

/** 优惠条件：下拉按这个先后列 */
const discountTypes = ['month', 'days', 'before_due'] as const satisfies readonly Discount['type'][];
const discountNames: Record<Discount['type'], string> = {
  month: '当月结清',
  days: '单据后若干天内付',
  before_due: '到期前提前若干天付',
};
/** 分期的到期规则：单据后天数、几个月后每月几号 */
type Rule = Installment['rule'];
/** 换分期方式时的初值 */
const newRule = (type: string): Rule =>
  type === 'days' ? { type: 'days', days: 0 } : { type: 'monthly', months: 0, paymentDay: 25 };

/** 一节可增删的明细怎么画：节标题、加一条的按钮和初值、表头、一行的各格、删除按钮的叫法、没有时的说明 */
type LinesProps<T> = {
  title: string;
  hint?: string;
  addLabel: string;
  blank: T;
  rows: T[];
  onChange: (fn: (all: T[]) => T[]) => void;
  /** 表头（删除那一列不用写） */
  heads: ReactNode;
  /** 第 i 行除删除以外的各格；update 改这一行的几项 */
  cells: (row: T, i: number, update: (patch: Partial<T>) => void) => ReactNode;
  /** 第 i 行的删除按钮读作“删除……” */
  deleteLabel: (i: number) => string;
  empty: string;
};

/** 一节可增删的明细：标题旁“加一条”，下面一行一条、行末删除；一条都没有时写一句说明。 */
function TermLines<T>(props: LinesProps<T>) {
  const { title, hint, addLabel, blank, rows, onChange, heads, cells, deleteLabel, empty } = props;
  const update = (i: number, patch: Partial<T>) =>
    onChange((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <FormSection
      title={title}
      hint={hint}
      columns={1}
      extra={
        <button type="button" className="secondary" onClick={() => onChange((all) => [...all, blank])}>
          <Plus size={14} aria-hidden="true" />
          {addLabel}
        </button>
      }
    >
      {rows.length ? (
        <div className="line-table fin-term-lines">
          <table>
            <thead>
              <tr>
                {heads}
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {cells(row, i, (patch) => update(i, patch))}
                  <td>
                    <RowDelete
                      label={deleteLabel(i)}
                      onClick={() => onChange((all) => all.filter((_, j) => j !== i))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="fin-term-empty">{empty}</p>
      )}
    </FormSection>
  );
}

export function DiscountsSection({
  discounts,
  onChange,
}: {
  discounts: Discount[];
  onChange: (fn: (all: Discount[]) => Discount[]) => void;
}) {
  return (
    <TermLines
      title="现结优惠"
      addLabel="加一档优惠"
      blank={{ type: 'month', days: 0, rate: '' }}
      rows={discounts}
      onChange={onChange}
      heads={
        <>
          <th>什么时候付</th>
          <th className="num">天数</th>
          <th className="num">优惠比例</th>
        </>
      }
      cells={(d, _, update) => (
        <>
          <td>
            <select
              aria-label="优惠条件"
              value={d.type}
              onChange={(e) => {
                const type = optionOf(discountTypes, e.target.value);
                if (type) update({ type });
              }}
            >
              {discountTypes.map((k) => (
                <option key={k} value={k}>
                  {discountNames[k]}
                </option>
              ))}
            </select>
          </td>
          <td className="num">
            {d.type === 'month' ? (
              <span className="fin-term-empty">—</span>
            ) : (
              <UnitInput
                unit="天"
                type="number"
                aria-label="天数"
                min={0}
                value={d.days}
                onChange={(e) => update({ days: num(e.target.value) })}
              />
            )}
          </td>
          <td className="num">
            <UnitInput
              unit="%"
              aria-label="优惠比例"
              inputMode="decimal"
              required
              value={d.rate}
              onChange={(e) => update({ rate: e.target.value })}
            />
          </td>
        </>
      )}
      deleteLabel={(i) => '删除第 ' + (i + 1) + ' 档优惠'}
      empty="没有现结优惠。"
    />
  );
}

/** 一期怎么算到期：单据后几天，或几个月后每月几号 */
function RuleInputs({ rule, change }: { rule: Rule; change: (rule: Rule) => void }) {
  if (rule.type === 'days')
    return (
      <span className="fin-term-rule">
        单据后
        <input
          type="number"
          aria-label="天数"
          min={0}
          value={rule.days}
          onChange={(e) => change({ ...rule, days: num(e.target.value) })}
        />
        天
      </span>
    );
  return (
    <span className="fin-term-rule">
      <input
        type="number"
        aria-label="月数"
        min={0}
        value={rule.months}
        onChange={(e) => change({ ...rule, months: num(e.target.value) })}
      />
      个月后
      <input
        type="number"
        aria-label="每月几号"
        min={1}
        max={31}
        value={rule.paymentDay}
        onChange={(e) => change({ ...rule, paymentDay: num(e.target.value) })}
      />
      号
    </span>
  );
}

export function InstallmentsSection({
  installments,
  onChange,
}: {
  installments: Installment[];
  onChange: (fn: (all: Installment[]) => Installment[]) => void;
}) {
  return (
    <TermLines
      title="分期"
      hint="一般不用。比例合计须为 100%。"
      addLabel="加一期"
      blank={{ rate: '', rule: { type: 'days', days: 0 } }}
      rows={installments}
      onChange={onChange}
      heads={
        <>
          <th>期</th>
          <th className="num">比例</th>
          <th>怎么算到期</th>
          <th>时间</th>
        </>
      }
      cells={(p, i, update) => (
        <>
          <td className="fin-term-index">第 {i + 1} 期</td>
          <td className="num">
            <UnitInput
              unit="%"
              aria-label="分期比例"
              inputMode="decimal"
              required
              value={p.rate}
              onChange={(e) => update({ rate: e.target.value })}
            />
          </td>
          <td>
            <select
              aria-label="分期方式"
              value={p.rule.type}
              onChange={(e) => update({ rule: newRule(e.target.value) })}
            >
              <option value="days">单据后天数</option>
              <option value="monthly">几个月后每月几号</option>
            </select>
          </td>
          <td>
            <RuleInputs rule={p.rule} change={(rule) => update({ rule })} />
          </td>
        </>
      )}
      deleteLabel={(i) => '删除第 ' + (i + 1) + ' 期'}
      empty="不分期，整笔一个到期日。"
    />
  );
}
