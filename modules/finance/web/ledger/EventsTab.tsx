import { useState } from 'react';
import { FormMessage, useConfirm, notify, useAction, type Col } from '../../../core/web/index';
import { pageParams, today } from '../../../core/shared/index';
import { financeStatusName } from '../../shared/labels';
import { useFinPerms } from '../fin-api';
import { UnsyncedNotice } from '../reports/unsynced';
import { type HeadFn } from '../layout';
import { FinList, col, mon } from '../table';
import { useDetailRow } from '../detail';
import { Status } from '../status';
import EventPanel, { canGenerate, problemOf, sourceName, statusOf, type EventRow } from './EventPanel';
import { generateEventVoucher, listEvents } from './ledger-api';

/** 业务单据列表的列 */
const eventColumns: Col<EventRow>[] = [
  col('date', '日期'),
  col('source_kind', '来源', { render: sourceName }),
  col('number', '单号', { render: (r) => r.number || r.source_id }),
  col('status', '状态', { render: (r) => <Status value={statusOf(r)} /> }),
  // 说明是长句，详情里有全文；1280 宽打开详情时收起，日期、单号、状态、金额一直显示
  col('problem', '说明', { wrap: true, render: (r) => problemOf(r) || '—', priority: 'mid' }),
  mon('amount_cents', '金额（元）'),
];

/** 状态下拉能选的（接口的 status 筛选），叫法取财务状态表；下拉另有空值“全部” */
const statusValues = [
  'ready',
  'info_pending',
  'difference',
  'awaiting_allocation_reversal',
  'cost_pending',
  'waiting_invoice',
  'source_deleted',
];
const statusChoices = [['', '全部'], ...statusValues.map((s) => [s, financeStatusName(s) ?? s])];

/**
 * 地址里带 status 时按它筛（结账页“去处理”按类带过来；status=all 看全部），
 * 认不出的和没带的默认“可记账”。
 */
export function initialStatus(param: string | undefined): string {
  if (param === 'all') return '';
  return statusValues.find((s) => s === param) ?? 'ready';
}

/**
 * 业务单据：送货、到货确认后自动进来，在这里生成凭证或处理差异。
 * 页头主按钮“生成凭证（N）”一次给本页可记账的单据生成待记账凭证，先确认。
 */
export default function EventsTab({ head }: { head: HeadFn }) {
  const perms = useFinPerms();
  const [status, setStatus] = useState(() => initialStatus(pageParams('finance-ledger', location.hash).status));
  const [confirmDialog, confirm] = useConfirm();
  const detail = useDetailRow<EventRow>();
  const action = useAction();
  const ready = detail.rows.filter(canGenerate);
  const generateAll = async () => {
    const moved = ready.filter((r) => r.booking_date).length;
    if (
      !(await confirm({
        title: '给 ' + ready.length + ' 张单据生成凭证',
        message:
          '按记账模板生成待记账凭证，到“凭证”页签审核、记账后才生效。' +
          (moved ? '其中 ' + moved + ' 张所在月份已结账，记到最早没结账的月份。' : ''),
        confirmLabel: '生成凭证',
      }))
    )
      return;
    await action.run(async () => {
      for (const r of ready) await generateEventVoucher(r);
      notify('已为 ' + ready.length + ' 张单据生成待记账凭证。');
    });
  };
  return (
    <>
      {head({
        primary:
          perms.edit && ready.length > 0
            ? { label: '生成凭证（' + ready.length + '）', disabled: action.busy, onClick: () => void generateAll() }
            : null,
      })}
      <div className="fin-toolbar">
        <select aria-label="单据状态" value={status} onChange={(e) => setStatus(e.target.value)}>
          {statusChoices.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
        <span className="fin-note">送货、到货确认后自动进来，这里是记账前的处理。缺税率的到月度台账补。</span>
      </div>
      {/* 业务单据不分月份：数到这个月底还没进财务的 */}
      <UnsyncedNotice period={today().slice(0, 7)} />
      <FormMessage close={action.clear}>{action.error}</FormMessage>
      <FinList
        list={listEvents}
        label="业务单据"
        query={{ status: status || undefined }}
        {...detail.list}
        empty={status === 'ready' ? '没有可记账的单据' : '没有符合条件的单据'}
        cols={eventColumns}
      />
      {detail.panel && <EventPanel key={detail.panel.row.id} {...detail.panel} />}
      {confirmDialog}
    </>
  );
}
