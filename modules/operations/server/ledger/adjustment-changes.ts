// 盘点流水的改动记号（基础的 changeTrail）：财务补扫只对照改过的盘点流水。盘点流水的表头（adjustmentHeads）看流水本身和它的修订记录：
// stock_movements 改前或改后是盘点的增删改记流水编号，stock_movement_revisions 增删改记它挂的流水编号。
import type { DatabaseSync } from 'node:sqlite';
import { registries } from '../../../core/server/index.js';
import { adjustmentAction } from './read-movements.js';

const ADJUSTMENTS = 'stock_adjustments';
/** 触发器里不能带参数，盘点的 action 拼进 SQL */
const ADJUST = `'${adjustmentAction}'`;

registries.changeTrail.register('采购库存', {
  trails: [ADJUSTMENTS],
  install(db) {
    db.exec(`
      CREATE TEMP TRIGGER trail_stock_movements_I AFTER INSERT ON main.stock_movements WHEN NEW.action=${ADJUST}
      BEGIN SELECT change_trail('stock_adjustments',NEW.id); END;
      CREATE TEMP TRIGGER trail_stock_movements_U AFTER UPDATE ON main.stock_movements
        WHEN OLD.action=${ADJUST} OR NEW.action=${ADJUST}
      BEGIN SELECT change_trail('stock_adjustments',OLD.id); SELECT change_trail('stock_adjustments',NEW.id); END;
      CREATE TEMP TRIGGER trail_stock_movements_D AFTER DELETE ON main.stock_movements WHEN OLD.action=${ADJUST}
      BEGIN SELECT change_trail('stock_adjustments',OLD.id); END;
      CREATE TEMP TRIGGER trail_stock_movement_revisions_I AFTER INSERT ON main.stock_movement_revisions
      BEGIN SELECT change_trail('stock_adjustments',NEW.movement_id); END;
      CREATE TEMP TRIGGER trail_stock_movement_revisions_U AFTER UPDATE ON main.stock_movement_revisions
      BEGIN SELECT change_trail('stock_adjustments',OLD.movement_id); SELECT change_trail('stock_adjustments',NEW.movement_id); END;
      CREATE TEMP TRIGGER trail_stock_movement_revisions_D AFTER DELETE ON main.stock_movement_revisions
      BEGIN SELECT change_trail('stock_adjustments',OLD.movement_id); END;
    `);
  },
});

/** 这条连接在游标以后增删改过的盘点流水编号（含修订记录变了的）；这条连接没装上记号是 null */
export const changedAdjustments = (db: DatabaseSync, cursor: number) => registries.changeTrail.since(db, ADJUSTMENTS, cursor);
