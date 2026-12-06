/**
 * 一个提示词模块的提示词库交给识别导入、助手时的形状（纯形状，不挂在哪个插座值上）。装配从插座 aiForApp 的
 * prompts.openAll 打开三个提示词模块，按这个类型交给识别导入（订单识别、送货单识别）和助手（人设、改提示词的命令）；
 * 两家只用这里写的成员。实现是 prompt-presets.ts 的 PromptPresetManager，插座 aiForApp 的 Own 限定它对得上这里。
 */
import type { PromptAction, PromptPreset, PromptPresetUsage, PromptState } from '../../shared/index.js';

export type PromptPresets = {
  /** 整份提示词配置：各预设、当前用哪一份、版本号 */
  view(): PromptState;
  /** 当前用的那份预设，和记进识别、对话记录的用量记号（编号、名字、版本号、内容的哈希） */
  snapshot(): { preset: PromptPreset; usage: PromptPresetUsage };
  /** 改提示词（保存、复制、启用、删除、恢复默认）：raw 带 expectedRevision，版本号对不上报 409 */
  change(action: PromptAction, raw: unknown): PromptState;
};
