import { pageHref, pageIdOf } from '../../core/shared/index';
import { useEffect, useRef } from 'react';
import type { FlowDocView, FlowKind } from '../shared/index.js';
import { readOnlyNotice, notify } from '../../core/web/index';
import type { FlowDesk } from './useFlowDesk';
import { readFlow } from './flow-api';

type LaunchOptions = {
  desk: FlowDesk;
  mode: FlowKind;
  kind: FlowKind;
  setKind: (kind: FlowKind) => void;
  archived: boolean;
  onClose?: () => void;
  /** 安排生产只有一个窗口（TaskPlanDialog）：从链接新建生产任务时打开它，带着订单 */
  planTask: (orderIds: number[]) => void;
};

/** 只读账号从链接、搜索面板或别的页面点进来要新建、办理的：不打开编辑窗，说一句为什么 */
function refuse(desk: FlowDesk) {
  desk.setError(readOnlyNotice);
  desk.setOpened(true);
  return true;
}

/** 链接里的单据在列表里：按参数编辑、核对、导出送货单，或只看；只读账号只看这张，不打开编辑和核对 */
function showLinkedRow(desk: FlowDesk, row: FlowDocView, params: URLSearchParams) {
  const writing = ['edit', 'review'].some((key) => params.get(key) === '1');
  if (writing && !desk.canEdit) {
    desk.setError(readOnlyNotice);
    desk.setView(row);
  } else if (params.get('edit') === '1' && row.status === 'draft') void desk.begin(row);
  else if (params.get('review') === '1' && row.status === 'draft') void desk.review(row);
  // 送货单直接打开导出窗（待送货的导出就是出库，已出库的重新下载）
  else if (params.get('export') === '1' && row.kind === 'delivery') desk.setExporting(row);
  else desk.setView(row);
}

/** 链接里的单据打不开时说的话（单据页弹出来的窗口、到货送货页“已归档”档） */
export const linkedMissingText = '没找到这张单据，可能已被删除或归档，请刷新后再看。';

/** 链接里的单据打不开：从别处点开的（读取失败、已删除或已归档）说清原因再关窗，不能点了没反应；单据页里不说 */
function linkedMissing(desk: FlowDesk) {
  if (!desk.dialogOnly) return;
  if (!desk.error) desk.setError(linkedMissingText);
  desk.setOpened(true);
}

/**
 * 按编号读到的链接里那张单据能不能在眼前打开：种类要对（生产任务页的链接是完工单时切到完工记录，给 'production'）；
 * 归档与否要和眼前这一档一样（从别处弹出来的窗口看的是没归档的那一档，所以订单详情里点已归档的任务说没找到）。
 * 对不上给 null。到货、送货页“已归档”档按编号单读的那张也按它看。
 */
export function linkedDocFit(
  doc: { kind: FlowKind; archived?: boolean },
  o: { kind: FlowKind; mode: FlowKind; archived: boolean },
): 'show' | 'production' | null {
  const switching = doc.kind !== o.kind && o.mode === 'task' && doc.kind === 'production';
  if (doc.kind !== o.kind && !switching) return null;
  if (!!doc.archived !== o.archived) return null;
  return switching ? 'production' : 'show';
}

/**
 * 打开链接里的那张单据：按编号单读（列表分页了，不一定在这一页），能不能开照 linkedDocFit。
 * 读是异步的，开始读了就算办完（返回 true）。
 */
function openLinkedDoc(o: LaunchOptions, params: URLSearchParams) {
  const { desk } = o;
  readFlow(Number(params.get('doc')))
    .then((doc) => {
      const fit = linkedDocFit(doc, o);
      if (!fit) return linkedMissing(desk);
      if (fit === 'production') o.setKind('production');
      showLinkedRow(desk, doc, params);
      desk.setOpened(true);
    })
    .catch(() => linkedMissing(desk));
  return true;
}

/**
 * 链接要给哪张生产任务登记完工（task=编号）；不是登记完工的链接给 null。登记完工窗口不分生产任务、完工记录哪一边，
 * 所以 #production?task= 不带 view=production 也打开
 */
export function linkedCompletionTask(kind: FlowKind, params: URLSearchParams) {
  return (kind === 'task' || kind === 'production') && params.get('task') ? Number(params.get('task')) : null;
}

/** 链接要登记完工或新建：返回 true 是办完了，false 是链接里没有这些 */
function openLinkedCreate(o: LaunchOptions, params: URLSearchParams) {
  const { desk, kind } = o;
  const task = linkedCompletionTask(kind, params);
  if (task) {
    // 登记完工只有一个窗口：从订单、今日带着任务进来，打开登记完工窗口，只列这一张
    if (!desk.canEdit) return refuse(desk);
    desk.setOpened(true);
    void desk.openCompletion([task]);
    clearLinkFromAddress(desk, kind);
    return true;
  }
  if (!(desk.hasLaunch || params.get('create') === '1' || params.get('order'))) return false;
  if (!desk.canEdit) return refuse(desk);
  // 安排生产、登记完工各只有一个窗口；单据编辑窗只用来新建没有采购单的到货
  if (kind === 'task') o.planTask(params.get('order') ? [Number(params.get('order'))] : []);
  else if (kind === 'production') void desk.openCompletion([]);
  else void desk.begin();
  clearLinkFromAddress(desk, kind);
  return true;
}

/**
 * 地址栏里的新建、登记完工链接（create=1、order=、task=）打开窗口以后就从地址里拿掉：关了窗口地址不留着它，
 * 刷新不会再弹一次。从别处带参数弹出来的（launch）不看地址栏，不动。
 */
function clearLinkFromAddress(desk: FlowDesk, kind: FlowKind) {
  if (desk.hasLaunch || desk.dialogOnly || pageIdOf(location.hash) !== 'production') return;
  history.replaceState(null, '', pageHref('production', { view: kind === 'production' ? 'production' : undefined }));
}

/**
 * 按链接参数（地址栏，或从别处带来的 launch）打开单据窗口：打开某张单据
 * （编辑、核对、导出送货单）、登记某张任务的完工、带着内容新建。只开一次。
 * 从别处弹出（dialogOnly）时，窗口全关了就退出；没办成的事用页面底部提示说出原因，不悄悄关掉。
 */
export function useFlowLaunch(o: LaunchOptions) {
  const { desk, onClose } = o;
  const { auth, busy, error, dialogOnly } = desk;
  const linkedOpened = useRef(false);
  // 每次都按这一次渲染的档案和权限判断；只在档案、办理状态、登录状态这些变了时去试，办成一次以后不再试
  const attempt = useRef(() => {});
  useEffect(() => {
    attempt.current = () => {
      if (linkedOpened.current || !auth?.actor || busy) return;
      const params = desk.linkParams();
      linkedOpened.current = params.get('doc') ? openLinkedDoc(o, params) : openLinkedCreate(o, params);
    };
  });
  useEffect(() => attempt.current(), [desk.data, busy, auth?.actor, o.kind]);
  const closing = useRef(false);
  useEffect(() => {
    if (dialogOnly && !closing.current && desk.opened && !busy && !desk.anyOpen) {
      // 从别处弹出的窗口都关了：没办成的事（例如核对时被服务端拒绝）用页面提示说出原因，不能悄悄关掉
      if (error && !desk.errorShown.current) notify(error, 'error');
      closing.current = true;
      onClose?.();
    }
  }, [dialogOnly, desk.opened, busy, desk.anyOpen, onClose, error, desk.errorShown]);
}
