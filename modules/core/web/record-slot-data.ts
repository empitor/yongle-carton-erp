/** 基础插槽只约定跨模块展示、操作和排产要读的字段。装配核对提供方的完整视图。 */

type RecordReference = { id: number; number: string };

export type OrderHintRow = {
  id: number;
  status: string;
  archived?: boolean;
  lines: readonly {
    id: number;
    productId: number;
    productName: string;
    specification: string;
    quantity: number;
    remainingQuantity: number;
    unit?: string;
  }[];
};

export type Receipt = {
  id: string;
  flowId: number;
  reference: string;
  date: string;
  status: string;
  effective: boolean;
  actorName: string;
  correctionOf: string | null;
  replacedBy: string | null;
  sourceId: string | null;
  reason: string;
  reversed: boolean;
  items: readonly {
    index: number;
    lineId: number | null;
    quantity: string;
    item: { name: string; unit: string };
  }[];
};

export type RecordStep = {
  kind: string;
  title: string;
  detail?: string;
  label?: string;
  params?: Record<string, string>;
};

export type RecordPlan = {
  done?: string;
  steps: readonly RecordStep[];
  notes: readonly string[];
  lines: readonly { id: number; available: string; production: string }[];
};

type BoardSize = {
  length?: number | null;
  width?: number | null;
  dimensionUnit?: string | null;
  material?: string;
  flute?: string;
};

type RelatedStock = BoardSize & {
  id: number;
  name: string;
  kind: string;
  unit: string;
  quantity: string;
  height?: number | null;
  specification?: string | null;
  productId: number | null;
  availableUnits: number;
};

type FlowSummary = RecordReference & {
  kind: string;
  status: string;
  date: string;
  plannedDate?: string | null;
  archived?: boolean;
  effective?: boolean;
  replacedBy?: number;
};

type RelatedTask = FlowSummary & {
  productId?: number | null;
  completed: string;
  pendingCompleted?: string;
  quantity: string;
  unit?: string | null;
  orderIds: readonly number[];
};

type RelatedDelivery = FlowSummary & {
  shippedAt?: string | null;
  deliveredAt?: string | null;
  lines: readonly { orderId?: number | null; orderLineId?: number | null; quantity: string }[];
};

type RelatedPurchase = RecordReference & {
  supplierName: string;
  orderDate: string;
  businessStatus: string;
  status: string;
  arrivalProgress: string;
  archived: boolean;
  lines: readonly BoardSize[];
};

type RelatedArrival = {
  id: string;
  flowId: number;
  number?: string;
  reference: string;
  date: string;
  status: string;
  pending: boolean;
  cancelled: boolean;
  effective: boolean;
  replacedBy: string | null;
};

export type RelatedData = {
  orders: {
    marks: readonly { id: number; page: number; title: string; fileName: string }[];
    tasks: readonly RelatedTask[];
    productions: readonly FlowSummary[];
    deliveries: readonly RelatedDelivery[];
    purchases: readonly RelatedPurchase[];
    stocks: readonly RelatedStock[];
  };
  purchases: {
    arrivals: readonly RelatedArrival[];
    orders: readonly (RecordReference & { customerName: string; deliveryDate: string })[];
    stocks: readonly RelatedStock[];
  };
};

type StockBatchMovement = {
  key: string;
  kind: 'batch' | 'other';
  date: string;
  label: string;
  inQuantity: string;
  remaining: string;
  remainingUnits: number;
};

type StockBatchOrigin = {
  documentId: number | null;
  number: string | null;
  documentVersion: number | null;
  taskId: number | null;
  taskNumber: string | null;
};

export type StockBatch = StockBatchMovement & StockBatchOrigin & {
  orders: readonly (RecordReference & { customerName: string })[];
  materials: readonly { stockId: number; name: string; material: string; flute: string; quantity: string }[];
  operator: string;
  notes: string;
  reason: string;
};

export type StockBatchFacts = {
  unit: string;
  open: readonly StockBatch[];
  depleted: readonly StockBatch[];
  depletedTotal: number;
  unmatchedUnits: number;
  unmatched: string;
};
