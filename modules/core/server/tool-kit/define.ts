// 只管：工具定义的写法——名字、说明、参数结构和执行函数写在一处。参数只在 check 里按这份结构校验一次，
// 执行函数拿到的是校验过的参数、类型由结构推出（z.output），不再校验、不再写第二份结构。
// 用的一方先用 makers<C, W>() 绑好上下文类型：C 是读、写工具拿到的，W 是流程类工具拿到的（带这一轮的会话）。
// 定义里的函数一律写成属性（不写方法简写）：这样 ToolDefinition 按上下文逆变检查，给不全上下文的一方放不进它的目录。
import type { z } from 'zod';
import type { Actor } from '../http/actor.js';
import type { ToolPlan, WorkflowCard } from './plan.js';
import type { InConversation, ReadExtra, ToolContext } from './context.js';

type Who = Actor | null | undefined;
/** 流程类工具出的卡片，带上确认时原样执行的参数 */
export type PlannedCard = WorkflowCard & { args: Record<string, unknown> };
/**
 * 校验过的一次调用：args 是校验后的参数；read、build、run、card 是这条工具的执行函数，已经绑好了参数（定义里写了才有）。
 * run 直接执行，card 出确认卡片：流程类哪次直接执行、哪次出卡片由用工具的一方的名单定。
 */
export type CheckedCall<C = ToolContext, W = InConversation<C>> = {
  args: unknown;
  read?: (ctx: C, who: Who, extra?: ReadExtra) => unknown;
  build?: (ctx: C, actor: Actor, binding: string) => ToolPlan;
  run?: (ctx: W) => unknown;
  card?: (ctx: W) => Promise<PlannedCard>;
};
/**
 * 工具目录里的一条。commit、stamp 拿的是存下来的方案；confirmed 拿的是流程类卡片存下来的参数（各自按存的结构核对）。
 * offers：校验过的调用上有没有 run、card（用的一方拿它和自己的名单对账，不用造参数去试）。
 */
export type ToolDefinition<C = ToolContext, W = InConversation<C>> = {
  name: string;
  description: string;
  risk: string;
  schema: z.ZodType;
  check: (raw: unknown) => CheckedCall<C, W>;
  commit?: (ctx: C, plan: ToolPlan, actor: Actor, binding: string) => unknown;
  stamp?: (ctx: C, plan: ToolPlan, actor: Actor) => unknown;
  confirmed?: (ctx: W, stored: unknown) => unknown;
  offers?: { run: boolean; card: boolean };
};
type Info<S extends z.ZodType> = { name: string; description: string; schema: S };
/** 流程类工具的参数都是对象（strictObject），卡片存的参数也是对象 */
type ObjectSchema = z.ZodType<Record<string, unknown>>;

/** 按上下文类型 C（读、写工具）和 W（流程类工具）绑好的几种写法 */
export function makers<C, W = InConversation<C>>() {
  /** 只按结构校验：执行在别处、按名字分派的工具（看页面、查提示词这类） */
  function toolSpec<S extends z.ZodType>(info: Info<S> & { risk: string }): ToolDefinition<C, W> {
    return { ...info, check: (raw) => ({ args: info.schema.parse(raw ?? {}) }) };
  }
  /** 只读工具：read 拿校验过的参数 */
  function readTool<S extends z.ZodType>(
    info: Info<S>,
    read: (ctx: C, args: z.output<S>, who: Who, extra?: ReadExtra) => unknown,
  ): ToolDefinition<C, W> {
    return {
      ...info,
      risk: 'read',
      check: (raw) => {
        const args = info.schema.parse(raw ?? {});
        return { args, read: (ctx, who, extra) => read(ctx, args, who, extra) };
      },
    };
  }
  /**
   * 写工具：build 拿校验过的参数生成方案（外壳已查过编辑权限），commit、stamp 拿存下来的方案。
   * run：流程类里按参数分的那种（用的一方名单里直接执行的那次）。
   */
  function planTool<S extends z.ZodType>(
    info: Info<S> & { risk: string },
    writer: {
      build: (ctx: C, tool: string, args: z.output<S>, actor: Actor, binding: string) => ToolPlan;
      commit: (ctx: C, plan: ToolPlan, actor: Actor, binding: string) => unknown;
      stamp?: (ctx: C, plan: ToolPlan, actor: Actor) => unknown;
      run?: (ctx: W, args: z.output<S>) => unknown;
    },
  ): ToolDefinition<C, W> {
    const { run } = writer;
    return {
      ...info,
      check: (raw) => {
        const args = info.schema.parse(raw ?? {});
        return {
          args,
          build: (ctx, actor, binding) => writer.build(ctx, info.name, args, actor, binding),
          ...(run ? { run: (ctx: W) => run(ctx, args) } : {}),
        };
      },
      commit: writer.commit,
      ...(writer.stamp ? { stamp: writer.stamp } : {}),
      ...(run ? { offers: { run: true, card: false } } : {}),
    };
  }
  /**
   * 流程类工具：run 直接执行、card 出卡片，都拿校验过的参数；card 没给 args 就存校验过的这份。
   * confirmed：人点确认后按卡片存的参数执行。
   */
  function workflowTool<S extends ObjectSchema>(
    info: Info<S>,
    act: {
      run?: (ctx: W, args: z.output<S>) => unknown;
      card?: (ctx: W, args: z.output<S>) => WorkflowCard | Promise<WorkflowCard>;
      confirmed?: (ctx: W, stored: unknown) => unknown;
    },
  ): ToolDefinition<C, W> {
    const { run, card, confirmed } = act;
    return {
      ...info,
      risk: 'workflow',
      check: (raw) => {
        const args = info.schema.parse(raw ?? {});
        return {
          args,
          ...(run ? { run: (ctx: W) => run(ctx, args) } : {}),
          ...(card
            ? {
                card: async (ctx: W) => {
                  const shown = await card(ctx, args);
                  return { ...shown, args: shown.args ?? args };
                },
              }
            : {}),
        };
      },
      ...(confirmed ? { confirmed } : {}),
      offers: { run: !!run, card: !!card },
    };
  }
  return { toolSpec, readTool, planTool, workflowTool };
}
