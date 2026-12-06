/**
 * 形状（不是插座）：几家前端插座都有的：读一张单据（flowWebForImport、flowWebForOverview），
 * 能更正、能改说明的单据种类（flowWebForAdmin、flowParts，单据流转前端自己也用）。
 */
import type { FlowApi } from '../../shared/index.js';

/** 能更正、能改说明的已生效单据 */
export type CorrectableKind = 'arrival' | 'delivery' | 'production';

/** 读一张单据（带明细和派生的进度） */
export type ReadFlow = (id: number) => Promise<FlowApi['GET /flow/:id']['response']>;
