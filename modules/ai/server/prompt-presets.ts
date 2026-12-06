import { rows } from '../schema/rows.js';
import { promptDatabase } from '../schema/prompts.js';
import type { DatabaseSync } from 'node:sqlite';
import { one, openVersionedSqlite, parseStoredJson } from '../../core/server/index.js';
import { randomUUID, createHash } from 'node:crypto';
import {
  promptRevisionSchema,
  promptSaveSchema,
  promptStateSchema,
  promptTargetSchema,
  type PromptAction,
  type PromptPreset,
  type PromptState,
} from '../shared/index.js';
import { forgetEdited, initialPromptState, refreshDefaults, restoreDefault } from './prompt-defaults.js';
import { AppError } from '../../core/server/index.js';
import type { PromptPresets } from './sockets/ai-prompt-presets.js';

/** 复制时名字留前 75 个字再接“ 副本”，不超过名称上限 80 字 */
const COPY_NAME_CHARS = 75;
/** 整份提示词配置最多 2 MB */
const MAX_DOCUMENT_BYTES = 2_097_152;
const documentRow = rows.prompt_settings.pick({ document: true });
/** 当前用的那份预设：结构核对过当前预设一定在，找不到说明程序有错 */
function activePreset(state: PromptState): PromptPreset {
  const preset = state.presets.find((p) => p.id === state.activeId);
  if (!preset) throw new Error('提示词配置里找不到当前预设');
  return preset;
}
/**
 * 一个模块的提示词库。默认内容由用它的模块给（defaultPreset：订单、送货单识别的在识别导入，助手的在助手），
 * AI 接入只管存取、跟着默认升级和恢复默认。装配交给识别导入、助手时按 sockets/ai-prompt-presets.ts 的 PromptPresets 交。
 */
export class PromptPresetManager {
  private db: DatabaseSync;
  constructor(
    file: string,
    private defaultPreset: () => PromptPreset,
  ) {
    this.db = openVersionedSqlite(file, promptDatabase);
    const latest = this.defaultPreset();
    this.db
      .prepare('INSERT OR IGNORE INTO prompt_settings(id,revision,document) VALUES(1,0,?)')
      .run(JSON.stringify(initialPromptState(latest)));
    const current = this.view(); // 损坏配置明确报错，不静默清空或覆盖。
    const refreshed = refreshDefaults(current, latest);
    if (refreshed.changed) this.write(refreshed.state, current.revision);
  }
  close() {
    this.db.close();
  }
  view(): PromptState {
    // 设置行在打开时就插好了，读不到说明库被改坏了
    const row = one(this.db, documentRow, 'SELECT document FROM prompt_settings WHERE id=1');
    if (!row) throw new Error('提示词库里没有设置行');
    return parseStoredJson(promptStateSchema, row.document, 'prompt_settings.document');
  }
  snapshot(): ReturnType<PromptPresets['snapshot']> {
    const state = this.view(),
      preset = activePreset(state);
    return {
      preset,
      usage: {
        id: preset.id,
        name: preset.name,
        revision: state.revision,
        hash: createHash('sha256').update(JSON.stringify(preset)).digest('hex'),
      },
    };
  }
  change(action: PromptAction, raw: unknown): PromptState {
    const expected = promptRevisionSchema.parse(raw).expectedRevision;
    let state = this.view();
    if (state.revision !== expected)
      throw new AppError('提示词预设已在其他页面修改，请重新加载后操作。', 409, 'stale');
    if (action === 'save') {
      const input = promptSaveSchema.parse(raw);
      const index = state.presets.findIndex((p) => p.id === input.preset.id);
      if (index < 0) state.presets.push(input.preset);
      else state.presets[index] = input.preset;
      if (input.activate) state.activeId = input.preset.id;
    } else {
      const input = promptTargetSchema.parse(raw),
        index = state.presets.findIndex((p) => p.id === input.id);
      if (index < 0) throw new AppError('提示词预设不存在。', 404);
      if (action === 'activate') state.activeId = input.id;
      if (action === 'copy') {
        const copy = structuredClone(state.presets[index]);
        copy.id = randomUUID();
        copy.name = copy.name.slice(0, COPY_NAME_CHARS) + ' 副本';
        copy.entries.forEach((e) => (e.id = randomUUID()));
        state.presets.push(copy);
      }
      if (action === 'delete' || action === 'restore') {
        if (input.confirmed !== true) throw new AppError('请确认删除或恢复默认操作。');
        if (action === 'restore') state = restoreDefault(state, input.id, this.defaultPreset());
        else {
          if (state.presets.length === 1) throw new AppError('至少保留一份提示词预设。');
          state.presets.splice(index, 1);
          if (state.activeId === input.id) state.activeId = state.presets[0].id;
        }
      }
    }
    return this.write(state, expected);
  }
  /** 带版本校验写回，版本号加一；改过的、删掉的预设顺手不再跟着默认走。 */
  private write(state: PromptState, expected: number): PromptState {
    const next = { ...forgetEdited(state), revision: expected + 1 };
    const document = JSON.stringify(promptStateSchema.parse(next));
    if (Buffer.byteLength(document) > MAX_DOCUMENT_BYTES)
      throw new AppError('提示词配置超过2MB，请精简条目。', 413);
    const result = this.db
      .prepare('UPDATE prompt_settings SET revision=?,document=? WHERE id=1 AND revision=?')
      .run(next.revision, document, expected);
    if (!result.changes) throw new AppError('提示词保存冲突，请重新加载。', 409, 'stale');
    return this.view();
  }
}
