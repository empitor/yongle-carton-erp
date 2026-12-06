import type { FlowDocView } from '../shared/index.js';
import { RAW_UNIT, today } from '../../core/shared/index';
import type { FlowKind } from '../shared/index.js';
import type { DeliveryEditing } from './delivery-stock';
import type { ProductionEditing } from './ProductionForm';
import type { TaskEditing } from './TaskForm';
import type { ArrivalEditing } from './sockets/flow-parts';

/** 新建这几种单据各有自己的窗口，单据编辑窗只装已有的单据 */
const ownWindow: Partial<Record<FlowKind, string>> = {
  task: '新建生产任务请用“安排生产”。',
  production: '登记完工请用“登记完工”，挂不挂生产任务都在那里登记。',
  delivery: '新建送货请用“安排送货”。',
};

/**
 * 单据编辑窗里正在改的单据（已有单据的副本，或新登记的空白到货单），按种类分，各是那种表单的编辑内容
 * （生产任务 TaskForm、完工 ProductionForm、送货 delivery-stock.ts）。保存时按这种单据的录入规则整理（flowInput）。
 */
export type FlowEditing = ArrivalEditing | TaskEditing | ProductionEditing | DeliveryEditing;

/** 到货单上新加的一行：空白纸板，数量没填 */
export const blankArrivalLine = () => ({
  stockId: null,
  purchaseLineId: null,
  item: {
    name: '',
    unit: RAW_UNIT,
    specification: '',
    material: '',
    flute: '',
    length: null,
    width: null,
    height: null,
    dimensionUnit: null,
    notes: '',
  },
  quantity: '',
  statedQuantity: null,
  unitPrice: null,
  // 计价方式留空（显示“待确认”），和到货单的录入结构一样不猜按平方米；挂了采购明细的保存时跟采购明细走
  priceBasis: null,
  statedArea: null,
  differenceReason: '',
});

/** 新登记的空白到货单：还没有编号和版本，不预填采购明细 */
const blankArrival = (): ArrivalEditing => ({
  kind: 'arrival' as const,
  date: today(),
  notes: '',
  actualTime: null,
  supplierId: null,
  reference: '',
  sourceId: null,
  lines: [blankArrivalLine()],
});

/**
 * 打开单据编辑窗时装进去的内容：编辑已有的单据就是它的副本。新建只剩没有采购单的到货（空白单，不预填采购明细）；
 * 安排生产、登记完工、安排送货各有自己的窗口（TaskPlanDialog、ProductionBatchDialog、DeliveryPlanDialog）。
 * 只算数据，不发请求。
 */
export function flowDocumentFor<K extends FlowKind>(k: K, value?: FlowDocView<K>) {
  if (value) return structuredClone(value);
  if (k !== 'arrival') throw new Error(ownWindow[k]);
  return blankArrival();
}
