// AI 接入模块主人夹具：别的模块的测试和 scripts/ui-check 直接建 AI 设置（AiSettingsManager，换假 DeepSeek、测试加密）、
// 直接建一个提示词模块的库（PromptPresetManager，给默认预设）时经这里，这两样不在出口（生产代码按插座类型
// AiSettings、PromptPresets 用，由装配经 aiForApp 打开）。
// 先加载出口：保留它的登记（提示词模块、操作名这些），和原来经出口引时一样
import '../server/index.js';

export { PromptPresetManager } from '../server/prompt-presets.js';
export { AiSettingsManager } from '../server/settings-manager.js';
