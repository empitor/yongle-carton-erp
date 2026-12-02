import { rows } from '../../schema/rows.js';
import { botDatabase } from '../../schema/bots.js';
import type { DatabaseSync } from 'node:sqlite';
import {
  InputError,
  one,
  openVersionedSqlite,
  credentialProtection,
  type SecretProtector,
} from '../../../core/server/index.js';
import {
  botChannels,
  botCredentialLabels,
  botSettingsSchema,
  inboxChannelLabels,
  type BotChannel,
} from '../../shared/index.js';
import type { BotCredentials } from './protocol.js';

const botRow = rows.bots.pick({ app_id: true, secret: true, enabled: true });

export class BotSettings {
  private db: DatabaseSync;
  constructor(
    file: string,
    private protector: SecretProtector = credentialProtection.protector,
  ) {
    this.db = openVersionedSqlite(file, botDatabase);
  }
  private row(channel: BotChannel) {
    return one(this.db, botRow, 'SELECT app_id,secret,enabled FROM bots WHERE channel=?', channel);
  }
  /** 给页面看的内容，永远不含 Secret。 */
  view(channel: BotChannel) {
    const row = this.row(channel);
    return { appId: row?.app_id ?? '', hasSecret: !!row?.secret, enabled: !!row?.enabled };
  }
  save(channel: BotChannel, raw: unknown) {
    const v = botSettingsSchema.parse(raw),
      old = this.row(channel),
      labels = botCredentialLabels[channel];
    if (!v.appId) throw new InputError('请填写 ' + labels.appId);
    const secret = v.secret ? this.protector.protect(v.secret) : old?.secret;
    if (!secret) throw new InputError('请填写 ' + labels.secret);
    this.db
      .prepare(
        'INSERT INTO bots(channel,app_id,secret,enabled,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(channel) DO UPDATE SET app_id=excluded.app_id,secret=excluded.secret,enabled=excluded.enabled,updated_at=excluded.updated_at',
      )
      .run(channel, v.appId, secret, v.enabled ? 1 : 0, new Date().toISOString());
    return { ...this.view(channel), secretChanged: !!v.secret };
  }
  /** 已启用才返回明文，只给长连接使用。 */
  credentials(channel: BotChannel): BotCredentials | null {
    const row = this.row(channel);
    if (!row?.enabled || !row.secret) return null;
    return { appId: row.app_id, secret: this.protector.unprotect(row.secret) };
  }
  /** 启动时检查：换了服务账号或平台，已存的 Secret 解不开了。 */
  credentialWarning() {
    const broken = botChannels.filter((channel) => {
      const row = this.row(channel);
      if (!row?.secret) return false;
      try {
        this.protector.unprotect(row.secret);
        return false;
      } catch {
        return true;
      }
    });
    if (broken.length)
      return (
        '当前服务账号或平台无法解密已保存的' +
        broken.map((c) => inboxChannelLabels[c]).join('、') +
        ' Secret，请重新填写。'
      );
  }
  close() {
    this.db.close();
  }
}
