import { useSyncExternalStore } from 'react';
import { RefreshCw } from 'lucide-react';
import { FormMessage } from './Message';
import { serverUpgrade } from './server-upgrade';

/** 升级后的提示里那句话：提醒先保存（重新加载会丢掉没保存的）；还不知道版本号（按需加载的文件拿不到）时不写版本号 */
const upgradeText = (version: string) =>
  (version ? '系统已升级到 ' + version : '系统已升级') + '。保存好手上的内容后，点“重新加载”使用新版本。';

/**
 * 服务器升级了、页面还没刷新时常驻在页面顶上的一句提示和“重新加载”按钮（和页面出错兜底 ErrorBoundary 同一个叫法；
 * 发现和什么时候自己刷新见 server-upgrade.ts）。
 * 挂在登录后的主区域最上面（没登录时服务器不给版本头，发现不了）；没发现升级、服务器又换回本页的版本时什么都不画。
 */
export function UpgradeNotice() {
  const version = useSyncExternalStore(serverUpgrade.subscribe, serverUpgrade.current);
  if (version === null) return null;
  return (
    <FormMessage
      tone="info"
      action={
        <button type="button" className="secondary" onClick={() => location.reload()}>
          <RefreshCw size={14} aria-hidden="true" />
          重新加载
        </button>
      }
    >
      {upgradeText(version)}
    </FormMessage>
  );
}
