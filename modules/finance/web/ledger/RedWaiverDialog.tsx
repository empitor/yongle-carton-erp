import { useState } from 'react';
import {
  Facts,
  FormField,
  FormMessage,
  FormSection,
  Loading,
  Section,
  isConflict,
  yuan,
} from '../../../core/web/index';
import { errorMessage, today } from '../../../core/shared/index';
import { EditorShell } from '../editor';
import { useFinRead } from '../fin-api';
import { confirmRedWaiver } from './ledger-api';

/*
 * 红票不来、核对无误转主营业务成本的窗口（业务单据详情里点开）：先读预览（金额、凭证摘要、最早能填的日期），
 * 选日期确认。服务端拦下的（到货没撤销、已经转过、还有没记账的红票、没有等红票的金额、日期太早）原话显示在窗口里；
 * 预览以后数据变了，原地换成最新的预览，不弹第二个窗。
 */

/** 转成本日期默认今天；今天比最早能填的日子（到货撤销那个月 1 号，已结账的顺延）还早就用那天 */
export const redWaiverDate = (earliest: string | null, now: string) => (earliest && earliest > now ? earliest : now);

export default function RedWaiverDialog({
  eventId,
  title,
  close,
  done,
}: {
  eventId: number;
  /** 这张到货在业务单据里的叫法（“到货 DH-…”），写在窗口标题下 */
  title: string;
  close: () => void;
  /** 办完：关掉详情（提示由窗口给） */
  done: () => void;
}) {
  const preview = useFinRead(['GET /finance/events/:id/red-waiver', { params: { id: eventId } }]);
  const plan = preview.data;
  const [date, setDate] = useState<string | null>(null);
  /** 上次确认被拒的原话：窗口顶上已经显示，重读的预览也拒同一句时不再显示第二遍 */
  const [refused, setRefused] = useState('');
  const day = date ?? redWaiverDate(plan?.earliestDate ?? null, today());
  const submit = async () => {
    if (!plan) throw new Error('还在读取要转的金额，请稍候再点。');
    try {
      const result = await confirmRedWaiver(eventId, { date: day, digest: plan.digest });
      done();
      return title + ' 已生成转主营业务成本凭证（' + yuan(result.amount) + ' 元），到凭证页记账。';
    } catch (e) {
      // 预览以后数据变了：原地读最新的预览，原话照样显示
      if (isConflict(e)) {
        setRefused(errorMessage(e));
        preview.reload();
      }
      throw e;
    }
  };
  return (
    <EditorShell
      title="核对无误，转主营业务成本"
      subtitle={title}
      size="sm"
      submitLabel="确认转成本"
      disabled={!plan || !!preview.error}
      note="生成待记账凭证，到凭证页记账后才算转完。"
      close={close}
      submit={submit}
    >
      <FormMessage>{preview.error === refused ? '' : preview.error}</FormMessage>
      {!plan ? (
        !preview.error && <Loading what="要转的金额" />
      ) : (
        <>
          <FormMessage tone="info">
            供应商不开红票时用：把留着等红票的钱从原材料转进主营业务成本。货款照发票付，应付不动；已抵扣的进项税要不要转出由会计定。之后红票真来了照常确认。
          </FormMessage>
          <Section title="要转的金额">
            <Facts
              items={[
                { label: '到货单', value: plan.number },
                { label: '转成本金额', value: yuan(plan.amount) + ' 元' },
                { label: '凭证摘要', value: plan.description, wide: true },
              ]}
            />
          </Section>
          <FormSection columns={1}>
            <FormField
              label="转成本日期"
              required
              hint={plan.earliestDate ? '不能早于 ' + plan.earliestDate + '（到货撤销那个月，已结账的顺延到最早没结账的月份）' : undefined}
            >
              <input
                type="date"
                required
                min={plan.earliestDate ?? undefined}
                value={day}
                onChange={(e) => setDate(e.target.value)}
              />
            </FormField>
          </FormSection>
        </>
      )}
    </EditorShell>
  );
}
