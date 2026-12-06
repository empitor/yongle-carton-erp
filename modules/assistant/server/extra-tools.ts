import type { Store } from '../../core/server/index.js';
import type { Actor } from '../../core/server/index.js';
import type { ImportManager } from '../../import/server/index.js';
import { AppError } from '../../core/server/index.js';
import { resetPreview, systemCheck, systemStatus, systemTools, type BackupSettings } from './tools/system.js';

const names = new Set(systemTools.map((t) => t.name));

/** 系统维护的助手工具（定义在 tools/system.ts）。都复用页面用的原服务，权限和审计不另开一套。 */
export class AssistantExtraTools {
  readonly store: Store;
  readonly imports: ImportManager;
  readonly backup: BackupSettings;
  /** 正在备份（tools/system.ts 的 systemBackup 改写），所以不是 private。 */
  backingUp = false;
  /** 都是建助手时给的 */
  constructor(deps: {
    store: Store;
    imports: ImportManager;
    backup: BackupSettings;
  }) {
    this.store = deps.store;
    this.imports = deps.imports;
    this.backup = deps.backup;
  }
  handles(name: string) {
    return names.has(name);
  }
  /** 只读工具 */
  read(name: string, raw: unknown, actor: Actor) {
    if (name === 'system.status') return systemStatus(this);
    if (name === 'system.check') return systemCheck(this);
    if (name === 'management.reset_preview') return resetPreview(this, raw, actor);
    throw new AppError('工具不是只读工具：' + name, 400);
  }
}
