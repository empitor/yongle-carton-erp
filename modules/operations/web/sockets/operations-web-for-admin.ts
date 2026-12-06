import type { StockItemView } from '../../shared/index.js';
import type { UiComponent } from '../../../core/web/index';

/** 交给数据管理前端的：关联记录里开出入库 / 盘点窗（和库存页同一个窗口） */
export type OperationsWebForAdmin = {
  MovementDialog: UiComponent<{
    item: Pick<StockItemView, 'id' | 'version' | 'name' | 'quantity' | 'unit'>;
    close: () => void;
    saved: () => void;
  }>;
};
