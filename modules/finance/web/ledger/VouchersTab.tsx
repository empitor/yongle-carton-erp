import { useEffect, useState } from 'react';
import { pageParams } from '../../../core/shared/index';
import { voucherStatusName } from '../../shared/index';
import { FormMessage, useConfirm, notify, stepper, useAction, col, type Col } from '../../../core/web/index';
import VoucherEditor from './VoucherEditor';
import VoucherPanel, { VoucherStatus } from './VoucherPanel';
import { PeriodInput, type HeadFn } from '../layout';
import { FinList } from '../table';
import { useFinPerms, type FinData } from '../fin-api';
import { listVouchers, voucherStep } from './ledger-api';
import { usePeriod } from '../page-state';
import { RedInk } from '../status';

/** 状态下拉：凭证的几种状态，叫法和凭证详情、导出同一份（voucherStatusName）；空的是全部 */
const voucherStates = [
  ['', '全部状态'],
  ...['draft', 'pending', 'approved', 'posted', 'void'].map((s) => [s, voucherStatusName(s) ?? s] as const),
];
/** 凭证列表的一行（凭证头） */
type VoucherRow = FinData<'GET /finance/vouchers'>['rows'][number];

/** 凭证列表的列：红字凭证的摘要前标“红字” */
const voucherColumns: Col<VoucherRow>[] = [
  col('number', '凭证号', { num: true }),
  col('date', '日期'),
  col('description', '摘要', {
    wrap: true,
    render: (r) =>
      r.reversal_of ? (
        <>
          <RedInk /> {r.description}
        </>
      ) : (
        r.description
      ),
  }),
  col('maker_name', '制单'),
  col('status', '状态', { render: (r) => <VoucherStatus value={r.status} /> }),
];

/** 凭证按状态往前推一步：未提交 → 提交审核 → 审核 → 记账。 */
const steps = [
  { from: 'draft', step: 'submit', label: '提交', done: '已提交审核', perm: 'edit' },
  { from: 'pending', step: 'approve', label: '审核', done: '已审核', perm: 'approve' },
  { from: 'approved', step: 'post', label: '记账', done: '已记账', perm: 'approve' },
] as const;

export default function VouchersTab({ head }: { head: HeadFn }) {
  const perms = useFinPerms();
  const [period, setPeriod] = usePeriod();
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<number | null>(() => pageParams('finance-ledger', location.hash).voucher ?? null);
  // 详情里点“冲销的是”那张凭证：页面不换，地址里的 voucher 变了也要跟着打开
  useEffect(() => {
    const follow = () => {
      const v = pageParams('finance-ledger', location.hash).voucher;
      if (v) setSelected(v);
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  const [creating, setCreating] = useState(false);
  const [rows, setRows] = useState<VoucherRow[]>([]);
  const action = useAction();
  const [confirmDialog, confirm] = useConfirm();
  // 只给当前能做的那一步：先提交，再审核，最后记账；每一步都先确认
  const next = steps.find((s) => perms[s.perm] && rows.some((r) => r.status === s.from));
  const picked = next ? rows.filter((r) => r.status === next.from) : [];
  const advance = async () => {
    if (!next) return;
    const ok = await confirm({
      title: next.label + '本页 ' + picked.length + ' 张凭证',
      message:
        next.step === 'post'
          ? '记账后凭证不能改、不能删，错了只能红字冲销。审核分离开着时，自己制的单不能自己审。'
          : next.step === 'approve'
            ? '审核后还要记账才生效。审核分离开着时，自己制的单会被拒绝并说明原因。'
            : '提交后等审核，审核、记账后才生效。',
      confirmLabel: next.label + ' ' + picked.length + ' 张',
    });
    if (!ok) return;
    await action.run(async () => {
      for (const row of picked) await voucherStep(row, next.step);
      notify(next.done + ' ' + picked.length + ' 张凭证。');
    });
  };
  const create = perms.edit ? { label: '新建凭证', onClick: () => setCreating(true) } : null;
  return (
    <>
      {head({
        children: <PeriodInput value={period} onChange={setPeriod} />,
        primary: next
          ? {
              label: next.label + '本页 ' + picked.length + ' 张',
              disabled: action.busy,
              onClick: () => void advance(),
            }
          : create,
        secondary: next ? create : null,
      })}
      <div className="fin-toolbar">
        <select aria-label="凭证状态" value={status} onChange={(e) => setStatus(e.target.value)}>
          {voucherStates.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <FormMessage close={action.clear}>{action.error}</FormMessage>
      <FinList
        list={listVouchers}
        label="凭证"
        query={{ period, status: status || undefined }}
        onData={(d) => setRows(d.rows)}
        onRow={(r) => setSelected(r.id)}
        selected={selected}
        empty="这个月还没有凭证"
        cols={voucherColumns}
      />
      {selected && (
        <VoucherPanel
          id={selected}
          close={() => setSelected(null)}
          steps={stepper(
            rows,
            (r) => r.id,
            selected,
            (r) => setSelected(r.id),
          )}
        />
      )}
      {creating && (
        <VoucherEditor close={() => setCreating(false)} saved={(id) => setSelected(id)} />
      )}
      {confirmDialog}
    </>
  );
}
