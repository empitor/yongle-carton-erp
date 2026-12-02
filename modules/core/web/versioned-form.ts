/** 编辑窗的表单：新建时的正文，改的时候带着打开窗口时读到的版本号 */
export type VersionedForm<Body> = Body & { version?: number };

/** 改一条：正文里要有打开时读到的版本号（服务端拿它做版本校验） */
export function edited<B extends { version?: number }>(form: B): B & { version: number } {
  const { version } = form;
  if (version === undefined) throw new Error('改记录要带打开时读到的版本号，请关掉窗口重新打开再改。');
  return { ...form, version };
}
