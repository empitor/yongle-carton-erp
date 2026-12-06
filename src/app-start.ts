// 入口（src/main.tsx）一打开就要、登录页也要用的几件事：读会话、安卓 App 的接通通道和保存文件、
// 密码框的长度上限、服务器升级后这一页能不能自己刷新。登录后的外壳（src/Shell.tsx）按需加载，
// 在这里给的插槽上补齐其余插槽（src/slots.ts），入口不用为这些把整个外壳下载下来。
import { PASSWORD_MAX_LENGTH } from '../modules/accounts/shared/index';
import { accountsWebForApp } from '../modules/accounts/web/index';
import { registerAccountSessionReader, type Slots } from '../modules/core/web/index';
import { inAndroidApp, startAppBridge } from './app-bridge';
import { APP_SAVE_TIMEOUT_MS, createAppSaver } from './app-save';
import type { EntrySlots } from './slots';

let autoReloadHere = false;
/** 现在显示的这一页能不能在服务器升级后自己刷新（src/main.tsx 交给 reloadAfterUpgrade；没登录时为假） */
export const autoReloadPage = () => autoReloadHere;
/** 登录后的外壳按 src/app-shell.ts 的 AUTO_RELOAD_PAGES 写；外壳卸下（退出到登录页）写回假 */
export function setAutoReloadPage(value: boolean) {
  autoReloadHere = value;
}

/**
 * 页面启动时调一次：装上读会话，接上安卓 App 的通道（返回键、分享文件、保存文件；浏览器里没人来接通，什么都不做），
 * 交出登录前就要的插槽。App 里保存内存里的文件交给 App（插槽 saveFile，和通道用同一个保存那一头），没接通时保存会报错，
 * 不会假装存好；浏览器和 Windows 外壳不填，交给浏览器下载。
 */
export function startApp(): Pick<Slots, EntrySlots> {
  registerAccountSessionReader(accountsWebForApp.session);
  const appSaver = createAppSaver(APP_SAVE_TIMEOUT_MS);
  startAppBridge(window, appSaver);
  const loginSlots = { passwordMaxLength: PASSWORD_MAX_LENGTH };
  return inAndroidApp(navigator.userAgent) ? { ...loginSlots, saveFile: appSaver.save } : loginSlots;
}
