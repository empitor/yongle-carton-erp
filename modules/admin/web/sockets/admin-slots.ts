/**
 * 前端-管理的页面里留给别家的位置（插槽）要的形状：本模块在 web/slots.ts 用基础的 componentSlot 按这里的形状取，
 * 装配（src/slots.ts）按提供方的插座值填，对不上编译不过。
 */
import type { UiComponent } from '../../../core/web/index';
import type { recordKinds } from '../../../flow/shared/index.js';

export type AdminSlots = {
  /** 删除业务记录（删除归档给）：先查会一起处理的记录，确认后删；删完 done 带一句给人看的结果 */
  DeleteRecords: UiComponent<{
    module: (typeof recordKinds)[number];
    rows: { id: number; version: number; status?: string; number?: string; name?: string }[];
    close(): void;
    done(message: string): void;
  }>;
};
