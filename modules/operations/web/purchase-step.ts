import type { PurchaseView } from '../shared/index.js';

type PurchaseStep = {
  key: string;
  kind: 'arrival' | 'export';
  title: string;
  detail: string;
  label: string;
  params?: Record<string, string>;
};

type PurchaseSteps = {
  done?: string;
  steps: PurchaseStep[];
  notes: [];
  lines: [];
};

type Purchase = { id: number; archived?: unknown; businessStatus?: string | null; arrivalProgress?: string | null };

/** 采购单的下一步：下单给供应商、登记到货 */
export function purchaseNextSteps(purchase: Purchase): PurchaseSteps {
  const result: PurchaseSteps = { steps: [], notes: [], lines: [] };
  if (purchase.archived) return result;
  if (purchase.businessStatus === '已取消') {
    result.done = '采购已取消';
  } else if (purchase.businessStatus === '待订货') {
    result.steps.push({
      key: 'export',
      kind: 'export',
      title: '下单给供应商',
      detail: '导出订货单交给供应商，下载完成后采购单变成待到货，到货页能看到。可以在采购单列表里勾选同一家供应商的几张一起导出。',
      label: '导出订货单',
    });
  } else if (purchase.arrivalProgress === '全部到货') {
    result.done = '已全部到货';
  } else {
    // 已订货的采购单已经在订货批次里待到货了，到货安排在订货单上
    result.steps.push({
      key: 'arrival',
      kind: 'arrival',
      title: '登记到货',
      detail: '供应商送货到了，按送货单填实到多少，确认后直接入库；没到齐的继续待到货。',
      label: '登记到货',
      params: { purchase: String(purchase.id) },
    });
  }
  return result;
}

export function nextPurchasePlan(row: PurchaseView, enabled: boolean) {
  return enabled && !row.archived ? purchaseNextSteps(row) : null;
}
