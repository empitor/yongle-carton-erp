// 只管：工具方案和卡片的形状——方案（ToolPlan）长什么样、存下来的方案怎么核对、卡片上的一行、流程类工具出的卡片。
// 哪些方案不可逆、只能在本机做、确认时要不要输密码，是用工具的一方的界限，不在这里。
import { z } from 'zod';

/** 卡片上给人看的一行 */
export type CardLine = { label: string; value: string };
/** 流程类工具出的卡片：args 是确认时原样执行的参数，不给就是校验过的那一份 */
export type WorkflowCard = {
  label: string;
  summary: CardLine[];
  warnings?: string[];
  args?: Record<string, unknown>;
};

/** 一份方案：写工具生成，人在卡片上确认后按它执行 */
export type ToolPlan = {
  tool: string;
  /** 各命令执行时要的参数（各命令自己的结构，执行时按它校验，比如 idAndInput） */
  args: Record<string, unknown>;
  label: string;
  highRisk: boolean;
  /** 改之前、试执行改之后的样子（各命令不同；卡片内容写进 summary） */
  before: unknown;
  after: unknown;
  warnings: string[];
  engine?: unknown;
  /** 流程类工具的卡片：确认时交给这条工具的 confirmed 执行，不走写工具的 commit */
  workflow?: true;
  /** 卡片上逐行给人看的内容（流程类卡片用；写工具的卡片按 before、after 列改了什么） */
  summary?: CardLine[];
};

/** 存下来的方案：核对它是一份方案，交出去的是存的那个对象本身（摘要按它算，不能改动） */
const planShape = z.looseObject({
  tool: z.string(),
  args: z.record(z.string(), z.unknown()),
  label: z.string(),
  highRisk: z.boolean(),
  warnings: z.array(z.string()),
  workflow: z.literal(true).optional(),
  summary: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
});
export const storedToolPlan = z.custom<ToolPlan>((value) => planShape.safeParse(value).success, '不是助手方案');
