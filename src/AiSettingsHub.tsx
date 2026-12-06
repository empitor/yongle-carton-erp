import { businessSettingsTab } from '../modules/assistant/shared/index';
import { pageHref, pageParams } from '../modules/core/shared/index';
import { lazy, Suspense, useEffect, useState } from 'react';
import { inboxWebForApp } from '../modules/inbox/web/index';
import type { AuthState } from '../modules/core/web/index';
import { promptModules } from '../modules/ai/shared/index';
import { documentsWebForApp } from '../modules/documents/web/index';
import { settingsTabsOf } from './app-shell';
import { loadWithDeletionRules } from './deletion-rules';

const AiSettingsPage = lazy(() => import('../modules/ai/web/pages').then((m) => ({ default: m.aiPagesForApp.AiSettingsPage })));
const PromptSettingsPage = lazy(() => import('../modules/ai/web/pages').then((m) => ({ default: m.aiPagesForApp.PromptSettingsPage })));
// 和全局助手同一块（登录后外壳就加载了，那一块用到删除归档的业务规则，照它一样带上规则），不进首屏
const AssistantPlugins = lazy(() =>
  loadWithDeletionRules(() => import('../modules/assistant/web/pages').then((m) => ({ default: m.assistantPagesForApp.AssistantPlugins }))),
);

/**
 * 设置：页签和财务各页用同一套样式（record-view-tabs fin-tabs）。
 * 插件与工具是开发和排查用的，归在最后的“高级”页签；链接参数仍是 tab=tools。
 * 只有一个页签的账号（业务人员、财务只有单据模板）不画分段条，直接是那一页。
 */
export default function AiSettingsHub({ actor }: { actor: NonNullable<AuthState['actor']> }) {
  const read = () => pageParams('ai-settings', location.hash).tab ?? 'api';
  const [hashTab, setTab] = useState(read);
  const [promptKind, setPromptKind] = useState(() =>
    pageParams('ai-settings', location.hash).assistant ? 'assistant' : 'sales-order',
  );
  useEffect(() => {
    const update = () => {
      setTab(read());
      if (pageParams('ai-settings', location.hash).assistant) setPromptKind('assistant');
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const tabs = settingsTabsOf(actor),
    shown = (key: string) => tabs.some(([k]) => k === key);
  // 页签谁看得到由 settingsTabsOf 定：链接指的页签这个账号看不到时落到单据模板，不发越权请求、不留白屏。
  // 一个页签都没有的账号（只读、出纳）侧栏没有设置，从链接进来只说一句。
  if (!tabs.length) return <p className="adm-muted" role="note">当前账号没有可改的设置。</p>;
  const tab = shown(hashTab) ? hashTab : businessSettingsTab;
  // 只有一页时没有页签条，各页就不是“页签的面板”
  const single = tabs.length === 1,
    panel = single ? undefined : 'tabpanel';
  return (
    <div className="adm-settings">
      {!single && (
        <nav
          className="record-view-tabs fin-tabs ai-settings-tabs adm-settings-tabs"
          aria-label="设置分类"
          role="tablist"
        >
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              className={tab === key ? 'selected' : ''}
              aria-selected={tab === key}
              onClick={() => (location.hash = pageHref('ai-settings', { tab: key }))}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      {tab === 'channels' && (
        <section role={panel} aria-label="消息接入">
          <inboxWebForApp.ChannelSettings />
        </section>
      )}
      {tab === 'templates' && (
        <section role={panel} aria-label="单据模板">
          <documentsWebForApp.DocumentTemplateSettings />
        </section>
      )}
      {shown('api') && (
        <section role={panel} aria-label="API 配置" hidden={tab !== 'api'}>
          <AiSettingsPage />
        </section>
      )}
      {tab === 'tools' && (
        <section role={panel} aria-label="高级：插件与工具">
          <Suspense fallback={<p role="status">正在打开…</p>}>
            <AssistantPlugins />
          </Suspense>
        </section>
      )}
      {shown('prompts') && (
        <PromptTab
          hidden={tab !== 'prompts'}
          kind={promptKind}
          select={setPromptKind}
          editable={Boolean(actor.superAdminMode)}
        />
      )}
    </div>
  );
}

function PromptTab({ hidden, kind, select, editable }: {
  hidden: boolean;
  kind: string;
  select: (kind: string) => void;
  editable: boolean;
}) {
  const module = promptModules.find((item) => item.id === kind) ?? promptModules[0];
  return (
    <section role="tabpanel" aria-label="提示词" hidden={hidden}>
      <div className="adm-prompt-module">
        <label className="adm-prompt-module-pick">
          <span>用于</span>
          <select aria-label="提示词用于" value={module.id} onChange={(e) => select(e.target.value)}>
            {promptModules.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <p className="adm-muted" role="note">
          {module.description} {module.usage.replace(/（[^）]*接入[^）]*）$/, '')}
        </p>
      </div>
      <PromptSettingsPage key={module.id} purpose={module.purpose} module={module.id} editable={editable} />
    </section>
  );
}

