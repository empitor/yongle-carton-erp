/**
 * 比较名字用的键，只用于比较，不改写保存的内容：统一全角半角（NFKC）、去空白、英文小写。识别结果对应客户、产品用它。
 * 两端都用的只有这一档；只有服务端用的 looseKey、duplicateKey（三档口径）在 modules/core/server/http/name-keys.ts。
 */
export const nameKey = (s: string) => s.normalize('NFKC').replace(/\s/g, '').toLowerCase();
