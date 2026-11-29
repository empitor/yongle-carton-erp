import { useState } from 'react';
import { PASSWORD_MAX_LENGTH } from '../../shared/accounts/index';
import { ConfirmDialog, FormField, FormMessage, FormSection, PasswordField, isConflict } from '../ui/index';
import { errorMessage } from '../../shared/core/index';
import type { BusinessResetScope, DataManagementApi, ResetPreview, ResetResult } from '../../shared/admin/index';
import { resetData } from './data-api';

/** 三种清理范围给人看的叫法：下拉的选项和确认窗的副标题同一份 */
export const resetScopeNames: Record<BusinessResetScope, string> = {
  business: '全部业务记录',
  'ai-imports': 'AI识别工作区及工作原件',
  all: '业务记录与AI识别工作区',
};

/** 清理影响那一句：面板上和确认窗里一字不差 */
export function resetImpact(scope: BusinessResetScope, preview: ResetPreview) {
  const total = Object.values(preview.tables || {}).reduce((a, b) => Number(a) + Number(b), 0);
  return (
    '将清空' +
    (scope === 'ai-imports' ? '识别工作区及其工作原件' : total + '条业务数据') +
    (scope === 'all' ? '，并清理全部AI识别工作区及工作原件' : '') +
    (scope === 'ai-imports' ? '。' : '，正式导入留下的原件归档一并删除。') +
    '此操作实际删除数据。'
  );
}

/** 范围和预览摘要（勾选过已结账的月份时带摘要）；本人密码在窗里加上 */
type ResetChoice = Omit<DataManagementApi['POST /management/reset']['body'], 'password'>;

/**
 * 初始化业务数据的确认窗：写明范围、清多少、已结账的月份、保留什么，输本人密码点“确认清空”才清
 * （本机管理员也要，服务端 POST /management/reset 核验，限流和登录记录同删除确认）。
 * 清完 done 交回结果；409 交给 conflicted（面板关窗、清掉预览、把原因用红字写在面板上），别的错写在窗里。
 */
export default function ResetConfirmDialog({
  scope,
  preview,
  choice,
  done,
  conflicted,
  close,
}: {
  scope: BusinessResetScope;
  preview: ResetPreview;
  choice: ResetChoice;
  done: (result: ResetResult) => void;
  conflicted: (message: string) => void;
  close: () => void;
}) {
  const [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const closed = preview.finance?.closed || [];
  async function confirm() {
    setBusy(true);
    setError('');
    try {
      done(await resetData({ ...choice, password }));
    } catch (e) {
      // 服务端回 409：预览以后范围变了（又有人加了记录、结了账），要重新查看清理影响
      if (isConflict(e)) {
        conflicted(errorMessage(e));
        return;
      }
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <ConfirmDialog
      title="初始化业务数据"
      subtitle={resetScopeNames[scope]}
      confirmLabel="确认清空"
      busyLabel="正在清空…"
      danger
      busy={busy}
      disabled={!password}
      error={error}
      close={close}
      onConfirm={() => void confirm()}
    >
      <FormMessage tone="warning">清空后不能恢复，归档页里也找不回。请核对范围和条数，再输本人密码确认。</FormMessage>
      <p>{resetImpact(scope, preview)}</p>
      {!!closed.length && <p>连同已结账的 {closed.map((c) => c.period).join('、')} 的凭证和账簿一起清掉。</p>}
      <p>账号、审计、AI配置、提示词和单据模板保留。</p>
      <FormSection columns={1}>
        <FormField label="输入本人密码确认清空" required>
          <PasswordField value={password} onChange={setPassword} autoComplete="current-password" maxLength={PASSWORD_MAX_LENGTH} />
        </FormField>
      </FormSection>
    </ConfirmDialog>
  );
}
