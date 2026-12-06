import type { PromptModuleId } from '../../shared/index';
import type { UiComponent } from '../../../core/web/index';

/** 装配的设置页按需加载的 API 配置页和提示词页 */
export type AiPagesForApp = {
  AiSettingsPage: UiComponent<object>;
  /** 一个提示词模块的预设：purpose 是识别还是助手（默认识别），editable 为 false 时只读（默认能改） */
  PromptSettingsPage: UiComponent<{
    module: PromptModuleId;
    purpose?: 'recognition' | 'assistant';
    editable?: boolean;
  }>;
};
