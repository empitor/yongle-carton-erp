import { useState } from 'react';
import { useAuthState, RecordKit } from '../../core/web/index';
import { FormField, FormMessage } from '../../core/web/index';
import { emit, notify } from '../../core/web/index';
import { businessResetScope, type BusinessResetScope, type ResetPreview, type ResetResult } from '../shared/index';
import { errorMessage } from '../../core/shared/index';
import { readResetPreview } from './data-api';
import ResetConfirmDialog, { resetImpact, resetScopeNames } from './ResetConfirmDialog';

/** 清完怎么说：清了多少条、几份 AI 工作区，原件归档删了几份；文件等整体提交后再删的照实说 */
function resetDoneMessage(scope: BusinessResetScope, r: ResetResult) {
  return (
    '已按实际范围清理 ' +
    r.count +
    ' 条' +
    (scope === 'all' ? '业务数据及' + r.aiImports + '份AI工作区' : '') +
    (r.cleanup === 'after-commit'
      ? '；AI工作区和原件归档会在本次操作整体提交后再删除，若整体回滚则保留。'
      : r.archives
        ? '，删除原件归档 ' + r.archives + ' 份。'
        : '。')
  );
}

function useResetPanel(cleared: () => void) {
  const auth = useAuthState(),
    [scope, setScope] = useState<BusinessResetScope>('business'),
    [preview, setPreview] = useState<ResetPreview | null>(null),
    [confirming, setConfirming] = useState(false),
    [busy, setBusy] = useState(false),
    // 没办成的原因（读影响出错、服务端回 409），红字留在面板上
    [error, setError] = useState(''),
    // 业务数据已清空但原件归档没删干净时的提醒，需要人去处理，单独醒目显示。
    [warnings, setWarnings] = useState<string[]>([]);
  const finance = preview?.finance,
    closed = finance?.closed || [],
    // 有已结账的月份就要勾选过才能清
    blocked = !!closed.length && !finance?.allowed;
  /** 读清理影响；clearClosedFinance 是“连已结账的月份一起清空”勾没勾 */
  async function readPreview(clearClosedFinance = false) {
    setBusy(true);
    try {
      setPreview(await readResetPreview(scope, clearClosedFinance));
      setError('');
      setWarnings([]);
    } catch (e) {
      // 读不到就不留上一次的预览：照旧的条数去清不可靠，红字和红按钮也不同时出现
      setPreview(null);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  /**
   * 确认窗办完（清完了，或服务端回 409 要重新看影响）：关窗、清掉预览；next 是清完要人去处理的归档提醒。
   * 409 里也有业务数据已清、AI 工作区没清完的，所以两种都让上面的列表和别的页面重读。
   */
  function settle(next: string[] = []) {
    setConfirming(false);
    setPreview(null);
    setWarnings(next);
    cleared();
    emit('erp-business-changed');
  }
  const chooseScope = (value: string) => {
    const next = businessResetScope.find((item) => item === value);
    if (next) setScope(next);
    setPreview(null);
  };
  return { allowed: !!auth?.actor?.localAdministrator, scope, chooseScope, preview, confirming, setConfirming, busy,
    error, setError, warnings, finance, closed, blocked, readPreview, settle };
}

function ResetConfirmation({ state }: { state: ReturnType<typeof useResetPanel> }) {
  const { preview, confirming, scope, finance, closed, settle, setError, setConfirming } = state;
  if (!preview || !confirming) return null;
  return (
    <ResetConfirmDialog
      scope={scope}
      preview={preview}
      // 勾选过已结账的月份：带上这次范围的摘要，服务端核对范围没变才清
      choice={{ scope, ...(finance && closed.length ? { clearClosedFinance: true, financeDigest: finance.digest } : {}) }}
      done={(r) => {
        settle(Array.isArray(r.warnings) ? r.warnings.filter((w: unknown) => typeof w === 'string' && w) : []);
        notify(resetDoneMessage(scope, r));
      }}
      conflicted={(text) => {
        settle();
        setError(text);
      }}
      close={() => setConfirming(false)}
    />
  );
}

/**
 * 数据管理最下面的“初始化业务数据”：默认收起。先选范围、看清理影响，
 * 影响确认后才出现红色的“永久清空所选范围”，点了打开确认窗（ResetConfirmDialog），输本人密码点“确认清空”才清。
 * 财务里有已结账的月份时，要先勾选“连已结账的月份一起清空”（勾选后重新读一次影响，拿到这次范围的摘要），
 * 提交时带上摘要；范围变了（期间又有人结账、加了记录）服务端回 409：关窗、清掉预览、原因用红字留在这里，
 * 直到重新点“查看清理影响”。清完关窗、结果用页面提示说（docs/界面/总规矩.md“办完和没办成”）。
 * 清空以后 cleared 让上面的记录列表重读（不然还显示清空前的记录）。
 */
export default function DataResetPanel({ cleared }: { cleared: () => void }) {
  const state = useResetPanel(cleared);
  const { allowed, scope, chooseScope, preview, setConfirming, busy, error, warnings, closed, blocked, readPreview } = state;
  if (!allowed) return null;
  return (
    <details className="adm-reset">
      <summary>
        <span>初始化业务数据</span>
        <small>本机最高管理员 · 清空后不能从归档恢复</small>
      </summary>
      <div className="adm-reset-body">
        <p className="adm-reset-note">
          清空选定范围，无法从归档页恢复。账号、审计、AI配置、提示词和单据模板保留。日常记录维护请使用上方编辑、归档和删除。
        </p>
        <div className="adm-reset-row">
          <FormField label="清理范围">
            <select
              aria-label="初始化数据范围"
              value={scope}
              onChange={(e) => chooseScope(e.target.value)}
            >
              {businessResetScope.map((s) => (
                <option key={s} value={s}>
                  {resetScopeNames[s]}
                </option>
              ))}
            </select>
          </FormField>
          <button className="secondary" disabled={busy} onClick={() => void readPreview()}>
            查看清理影响
          </button>
        </div>
        {preview && (
          <div className="adm-reset-impact">
            <p>{resetImpact(scope, preview)}</p>
            {!!closed.length && (
              <>
                <p>
                  财务里有 {closed.length} 个已结账的月份：{closed.map((c) => c.period).join('、')}。
                  清空会连这些月份的凭证和账簿一起清掉。
                </p>
                <label className="adm-check">
                  <input
                    type="checkbox"
                    aria-label="连已结账的月份一起清空"
                    checked={!!preview.finance?.clearClosedFinance}
                    disabled={busy}
                    onChange={(e) => void readPreview(e.target.checked)}
                  />
                  连已结账的月份一起清空
                </label>
              </>
            )}
            <button className="danger-solid" disabled={busy || blocked} onClick={() => setConfirming(true)}>
              永久清空所选范围
            </button>
          </div>
        )}
        <ResetConfirmation state={state} />
        <FormMessage>{error}</FormMessage>
        {warnings.map((w) => (
          <RecordKit.FormWarning key={w} className="adm-reset-warning">
            {w}
          </RecordKit.FormWarning>
        ))}
      </div>
    </details>
  );
}
