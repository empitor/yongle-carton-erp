// 归前端财务-甲。财务接口表“业务单据进财务”一块（服务端 modules/finance/server/routes.ts 的 eventRoutes）：补扫、待处理、补税率、生成凭证、红冲重做、核对。
// 补税率、生成凭证、红冲重做、核对的正文规则还在服务端（modules/finance/server/events/event-handling.ts、event-voucher.ts），先按 JSON 对象收。
import type { z } from 'zod';
import type { pagingSchema } from '../../core/shared/index.js';
import type { Data, Page } from './finance-api-shapes.js';
// 正文类型从 finance-bodies-events.ts 的规则推出（服务端照同一份校验）
import type { acknowledgeBody, eventResolveBody, redWaiverBody, taxCompletionBatchBody } from './finance-bodies-events.js';
import type { datedReasonBody, edit, request } from './finance-inputs.js';

/** 财务事件一行（fin_events 整行，照 modules/finance/server/events/event-shared.ts 的 readEvent）：snapshot 是存库的 JSON 文字 */
type FinanceEventRow = {
  id: number;
  source_kind: string;
  source_id: string;
  event_type: string;
  source_version: number;
  source_hash: string;
  date: string;
  amount_cents: number | null;
  status: string;
  voucher_id: number | null;
  problem: string | null;
  version: number;
  revenue_recognition: string | null;
  snapshot: string;
  previous_event_id: number | null;
  previous_status: string | null;
  party_kind: string | null;
  party_id: string | null;
  party_name: string | null;
  source_number: string | null;
  document_cents: number | null;
  theoretical_cents: number | null;
  missing_tax: number;
};
/**
 * 一条财务事件的详情（照 modules/finance/server/events/event-views.ts 的 get）：事件整行，快照解析好（来源单据内容、金额、缺什么，
 * 结构见 modules/finance/server/events/source-snapshot.ts，这里先按 JSON 对象），被它接手的上一条，和上一条比改了什么
 */
type FinanceEventDetail = Omit<FinanceEventRow, 'snapshot'> & {
  snapshot: Data;
  previous: FinanceEventRow | null;
  changes: { label: string; before: string; after: string }[];
};

/**
 * 业务单据列表一行（照 modules/finance/server/events/event-views.ts 的 list）：事件几列和单号；红冲状态（被冲的原单据 reversed、做红冲的那条 reversal）；
 * 红冲后会不会重做（rebuild）、单据已删时能不能保留凭证（keepable），都是 0 或 1；原来那张凭证；所在月份已结账时生成凭证记到哪天；
 * 已撤销、被更正替代的到货和更正出来的替代单红字冲销默认记哪天（correction_date，别的是 null）
 */
type EventListRow = {
  id: number;
  source_kind: string;
  source_id: string;
  event_type: string;
  date: string;
  amount_cents: number | null;
  status: string;
  voucher_id: number | null;
  problem: string | null;
  version: number;
  number: string | null;
  reversal_state: 'reversed' | 'reversal' | null;
  rebuild: number;
  keepable: number;
  previous_voucher_id: number | null;
  booking_date: string | null;
  correction_date: string | null;
  /**
   * 已撤销、被替代的到货（照 modules/finance/server/events/red-waiver.ts 的 listedWaivers）：还留着等红票的金额（分，大于 0 才能转），
   * 原应付上没作废的转成本凭证编号和状态（没转过是 null）；没记过账的应付、别的单据是 null
   */
  red_waiver: { held_cents: number; voucher_id: number | null; voucher_status: string | null } | null;
};

/** 红票不来转成本的预览：金额单位分，digest 确认时原样带回 */
export type RedWaiverPreview = {
  eventId: number;
  obligationId: number;
  number: string;
  amount: number;
  description: string;
  digest: string;
  /** 转成本日期最早能填哪天（到货撤销那个月 1 号，已结账的顺延到最早没结账月份）；查不到撤销日期是 null */
  earliestDate: string | null;
};

export type EventsApi = {
  /** 记账前要处理的业务单据，可按状态筛；同一张单据的几条排在一起 */
  'GET /finance/events': { query?: { status?: string } & z.input<typeof pagingSchema>; response: Page<EventListRow> };
  'GET /finance/events/:id': { response: FinanceEventDetail };
  /** 单张补税率（缺价格或数量时连金额），回补完的事件 */
  'POST /finance/events/:id/resolve': { body: z.input<typeof eventResolveBody>; response: FinanceEventRow };
  /** 按记账模板生成待记账凭证，回生成后的事件 */
  'POST /finance/events/:id/generate': { body: z.input<typeof edit>; response: FinanceEventRow };
  /** 红字冲销（单据还有效的接着按现在的内容重做），回处理后的事件和处理了什么 */
  'POST /finance/events/:id/correct': {
    body: z.input<typeof datedReasonBody>;
    response: FinanceEventRow & { handled: string };
  };
  /** 核对无误（盘点调整，或单据已删时保留原凭证），回核对后的事件 */
  'POST /finance/events/:id/acknowledge': { body: z.input<typeof acknowledgeBody>; response: FinanceEventRow };
  /** 撤销的到货等红票的金额转主营业务成本的预览：哪笔应付、转多少、凭证摘要，确认时带回 digest */
  'GET /finance/events/:id/red-waiver': { response: RedWaiverPreview };
  /** 按预览出转成本凭证（借主营业务成本、贷原材料，待记账）；body 是 requestId、date、digest */
  'POST /finance/events/:id/red-waiver': {
    body: z.input<typeof redWaiverBody>;
    response: { voucherId: number; amount: number };
  };
  /** 撤回没记账的转成本凭证（作废）；body 是 requestId */
  'POST /finance/events/:id/red-waiver/withdraw': { body: z.input<typeof request>; response: { voucherId: number } };
  /** 勾选的几张，或某个单位一个月待补的，一起补税率；回补完的每一条事件 */
  'POST /finance/tax-completion/batch': { body: z.input<typeof taxCompletionBatchBody>; response: FinanceEventRow[] };
};
