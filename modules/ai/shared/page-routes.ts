import { pageRegistry } from '../../core/shared/index.js';

const settingsTabIds = ['api', 'prompts', 'templates', 'channels', 'tools'] as const;
export type SettingsTab = (typeof settingsTabIds)[number];

const { flag, text, oneOf } = pageRegistry.params;
const readSettings = (p: URLSearchParams) => ({
  tab: oneOf(settingsTabIds)(p.get('tab')),
  assistant: flag(p.get('assistant')),
  q: text(p.get('q')),
});

declare global {
  interface ErpPageParamRegistry {
    'ai-settings': ReturnType<typeof readSettings>;
  }
}

pageRegistry.register({
  'ai-settings': { title: '设置', group: '系统', rank: 200, read: readSettings },
});
