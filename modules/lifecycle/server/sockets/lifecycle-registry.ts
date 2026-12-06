/**
 * 插座 lifecycleRegistry：删除归档留给业务模块的登记口子（客户产品订单、采购库存、单据流转加载时各自登记）：
 * 六类记录怎么读、什么时候不能归档、库存流水在删除预览里怎么摘要和计数、影响清单上的额外标记。
 * 实现（server/lifecycle.ts，经 server/index.ts 出去）标注这个类型；验收测试在 modules/lifecycle/tests/sockets/。
 */
import type { DeletionGraph, DeletionRow, Store, registerRecordKinds } from '../../../core/server/index.js';
import type { deletionBusiness } from '../../shared/deletion-business.js';
import type { DeletionImpactRow } from '../../shared/deletion-headline.js';
import type { BusinessRecordOf, RecordEntity } from '../../shared/record-types.js';

/** 往基础登记时写的模块名（和登记删除规则、记录种类同一种） */
export type ModuleName = Parameters<typeof registerRecordKinds>[0];

/** 一类记录怎么读：给了编号只读这几条，没给读全部 */
export type RecordReader<E extends RecordEntity> = (store: Store, includeArchived: boolean, ids?: readonly number[]) => BusinessRecordOf[E][];

/**
 * 一条“什么时候不能归档”：由知道这层关系的模块登记（各自的 deletion.ts）。同一类记录的几条按 order 从小到大查，
 * 第一条返回说明的就拦下，说明照原样给人看；返回 null 是这条不拦。
 */
export type ArchiveBlocker<E extends RecordEntity = RecordEntity> = {
  module: ModuleName;
  entity: E;
  order: number;
  check(store: Store, id: number, row: BusinessRecordOf[E]): string | null;
};

/** 流水是入库还是出库（叫法见 shared/deletion-words.ts） */
type Directions = Parameters<ReturnType<typeof deletionBusiness>['movementWord']>[0];

/** 删除预览“库存怎么变”那段话要的数，由库存模块按这次删除算（说法在 server/deletion-summary.ts） */
export type InventoryFigures = {
  /** 删的是库存品时：选中的这几个是成品还是原材料（说明里按它叫“这个原材料库存”） */
  subjectKinds?: string[];
  /** 被删库存品自己的流水笔数（分入库、出库），和这些库存品有几个、是成品还是原材料 */
  own: number;
  ownDirections?: Directions;
  ownItems: number;
  ownItemKinds?: string[];
  /** 按库存处理方式处理的流水笔数 */
  choice: number;
  choiceDirections?: Directions;
  /** 只解除关联、原样保留的流水笔数 */
  kept: number;
  keptDirections?: Directions;
  /** 被删的库存品里现在还有库存的（数量大于 0）：名称、成品还是原材料、现存数量和单位 */
  stockLeft?: { name: string; kind: string; quantity: string; unit: string }[];
};

type PlannedRow = { table: string; row: DeletionRow };

/** 库存模块提供的：删除确认用的流水摘要，和预览显示的数量（按库存处理方式处理的流水来自哪些单据） */
export type InventoryDeletion = {
  digest(read: DeletionGraph['rows']): unknown[][];
  figures(input: {
    table: string;
    selected: readonly number[];
    deletions: readonly PlannedRow[];
    updates: readonly (PlannedRow & { value: Record<string, unknown> })[];
    graph: Pick<DeletionGraph, 'ids' | 'byId' | 'rows' | 'policy'>;
  }): InventoryFigures & { choiceSources: { kind: string; id: number }[] };
};

/** 影响清单上一行能读到的：删除计算的读法，和某张表这次删掉的行 */
export type ImpactContext = Pick<DeletionGraph, 'byId' | 'gone'> & { deleted(table: string): readonly DeletionRow[] };
/** 影响清单上一行的额外标记（删除计算和范围摘要不读这些） */
export type ImpactProjection = (
  row: DeletionRow,
  action: 'delete' | 'detach',
  context: ImpactContext,
) => Pick<DeletionImpactRow, 'direction' | 'partOf' | 'keptBatch' | 'removedMovements'>;

export type LifecycleRegistry = {
  /** 登记一类记录怎么读；已经登记过同一类就报错（同一模块再登记也报），不悄悄盖掉 */
  registerReader: <E extends RecordEntity>(module: ModuleName, entity: E, read: RecordReader<E>) => void;
  /** 登记一条归档拦截；同一模块、同一类记录、同一个 order 再登记就报错 */
  registerArchiveBlocker: <E extends RecordEntity>(blocker: ArchiveBlocker<E>) => void;
  /** 库存模块登记删除预览的流水摘要和计数；只许登记一次 */
  registerInventoryDeletion: (rules: InventoryDeletion) => void;
  /** 表主人登记影响清单上的额外标记（按表名）；同一张表只许登记一次 */
  registerImpactDisplay: (rules: Readonly<Record<string, ImpactProjection>>) => void;
};
