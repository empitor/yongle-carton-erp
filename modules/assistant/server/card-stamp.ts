// 方案绑定的数据版本（stamp）：出卡片时记下相关记录的编号和版本号（库存品另记库存余额，归档了的标上），
// 确认时再取一遍比（previews.ts），对不上就是出卡片以后数据变了，卡片作废，并说出是哪几条（stale-card.ts 按单号或名称说）。
// 只按版本号这几列取（各记录的主人交的轻量读函数：卡片目录里的 versions、单据流转插座的 documentVersions），不读单据内容、不组装记录。
// 各命令自己有绑定的（tools/ 下写入表里的 stamp）不走这里。
import { AppError, type Store } from '../../core/server/index.js';
import { flowForAssistant } from '../../flow/server/index.js';
import { adminForAssistant } from '../../admin/server/index.js';
import type { Module } from './tools/context.js';
import { cardKind } from './tools/card-kinds.js';
import { field } from './chat/result-fields.js';
import type { toolKit } from '../../core/server/index.js';
type ToolPlan = toolKit.ToolPlan;

/** 记录模块和全站记录种类的对照（插座 adminForAssistant） */
const { isModule, recordKindOf, stockKindOf } = adminForAssistant.recordModules;

/** 一种记录的版本号这几列（主人交的）；目录里没有这种记录的版本号读法是程序错了 */
function versionsOf(store: Store, kind: string): unknown[] {
  const versions = cardKind(kind)?.versions;
  if (!versions) throw new AppError('卡片目录里没有 ' + kind + ' 的版本号读法。', 500);
  return versions(store);
}

/**
 * 方案参数里写了记录模块的：绑定这个模块的记录（按模块对应的全站记录种类取，库存品只取这一类；生产任务另带待入库的完工单）。
 * 流水不是能单独改的记录，没有自己的绑定（undefined，按通用的取）。
 */
function moduleVersions(store: Store, module: Module): unknown[] | undefined {
  return cardKind(recordKindOf(module))?.versions?.(store, stockKindOf(module));
}

/**
 * 只绑定当前方案涉及的业务域版本；审计、聊天变化不会使卡片误失效。
 * 参数里写了记录模块的绑定这个模块的记录和客户、产品；别的（按单据、库存品、订货单办事的）绑定库存品、采购单、订单和单据。
 */
export function planStamp(store: Store, plan: Pick<ToolPlan, 'args'>) {
  const module = field(plan.args, 'module');
  const rows = isModule(module) ? moduleVersions(store, module) : undefined;
  if (rows) return { rows, customers: versionsOf(store, 'customers'), products: versionsOf(store, 'products') };
  return {
    items: versionsOf(store, 'stock_items'),
    purchases: versionsOf(store, 'purchases'),
    orders: versionsOf(store, 'orders'),
    documents: flowForAssistant.documentVersions(store),
  };
}
