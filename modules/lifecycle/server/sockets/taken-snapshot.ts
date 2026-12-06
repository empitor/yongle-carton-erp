/**
 * 形状（不是插座）：拍过破坏前快照的凭证。lifecycleForSales.takeSnapshot 交出，lifecycleForFlow 的 deleteAfterSnapshot 收回；
 * 只有 takeSnapshot 交得出（删除引擎只认它自己交出去的），covers 是拍的是不是这个业务库。
 */
import type { Store } from '../../../core/server/index.js';

export type TakenSnapshot = { covers: (store: Store) => boolean };
