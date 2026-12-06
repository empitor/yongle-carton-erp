/**
 * 收进来的消息和文件存进收件箱（手动添加经 InboxService.ingest，三家机器人经 bots/manager.ts 的 inboxBots 直接调）。
 * 同一家、同一个编号收过的不再存；原件按 SHA-256 存一份。只写收件箱自己的两张表，不读订单关联。
 */
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { InputError, exists, inSavepoint, one, type Store } from '../../core/server/index.js';
import { itemRow } from './item-list.js';
import { INBOX_MAX_FILE, INBOX_MAX_FILE_TEXT, inboxChannels, inboxKinds, type InboxChannel, type InboxKind } from '../shared/index.js';

/** 收进来的一条消息（手动添加、三家机器人都按这个形状交来） */
export type InboxIncoming = {
  channel: InboxChannel;
  externalId: string;
  senderId?: string;
  senderName?: string;
  conversation?: string;
  kind: InboxKind;
  text?: string;
  file?: { name: string; mime: string; bytes: Uint8Array };
  receivedAt: string;
};

const incomingSchema = z.object({
  channel: z.enum(inboxChannels),
  externalId: z.string().min(1),
  senderId: z.string().optional(),
  senderName: z.string().optional(),
  conversation: z.string().optional(),
  kind: z.enum(inboxKinds),
  text: z.string().optional(),
  receivedAt: z.iso.datetime({ offset: true }),
  file: z
    .object({ name: z.string(), mime: z.string(), bytes: z.instanceof(Uint8Array) })
    .optional(),
});

/** 存一条收件，回它的编号；收过的（同一家、同一个编号）回原来那条的编号，不重复存 */
export function storeIncoming(store: Store, input: InboxIncoming) {
  const v = incomingSchema.parse(input),
    db = store.db;
  const existing = one(db, itemRow, 'SELECT * FROM inbox_items WHERE channel=? AND external_id=?', v.channel, v.externalId);
  if (existing) return existing.id;
  if (v.file && v.file.bytes.byteLength > INBOX_MAX_FILE)
    throw new InputError('文件不能超过' + INBOX_MAX_FILE_TEXT);
  const hash = v.file ? createHash('sha256').update(v.file.bytes).digest('hex') : null;
  return inSavepoint(db, () => {
    if (v.file)
      db.prepare('INSERT OR IGNORE INTO inbox_files(sha256,content,size) VALUES(?,?,?)').run(
        hash,
        v.file.bytes,
        v.file.bytes.byteLength,
      );
    const result = db
      .prepare(
        `INSERT INTO inbox_items(channel,external_id,sender_id,sender_name,conversation,kind,text,file_name,file_mime,file_size,file_sha256,received_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        v.channel,
        v.externalId,
        v.senderId ?? '',
        v.senderName ?? '',
        v.conversation ?? '',
        v.kind,
        v.text ?? '',
        v.file?.name ?? null,
        v.file?.mime ?? null,
        v.file?.bytes.byteLength ?? null,
        hash,
        v.receivedAt,
        new Date().toISOString(),
      );
    return Number(result.lastInsertRowid);
  });
}

/** 这一家的这个编号收过没有（机器人收到重发的消息先问这个） */
export function hasIncoming(store: Store, channel: string, externalId: string) {
  return exists(store.db, 'SELECT 1 FROM inbox_items WHERE channel=? AND external_id=?', channel, externalId);
}
