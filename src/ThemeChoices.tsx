import { useId, useSyncExternalStore } from 'react';
import { Sun, Moon, Monitor } from 'lucide-react';
import { listen, MenuItem, theme } from '../modules/core/web/index';

/** 页面现在套着的外观偏好；别的标签页改了、本页切换，都经 erp-theme-changed 通知到这里。 */
const subscribe = (notify: () => void) => listen('erp-theme-changed', notify);
const currentPreference = () => theme.valid(document.documentElement.dataset.themePreference);

const choices: [ReturnType<typeof theme.valid>, string, typeof Sun][] = [
  ['system', '跟随系统', Monitor],
  ['light', '浅色', Sun],
  ['dark', '深色', Moon],
];

/**
 * 账号菜单里的“外观”：小标题下三个单选项，选中的打勾，点一下就换（自动存在本浏览器），菜单不关。
 * 三项和小标题包成一组（role="group"，组名指向小标题），读屏在菜单里移到这几项时会念“外观”。
 */
export default function ThemeChoices() {
  const preference = useSyncExternalStore(subscribe, currentPreference);
  const heading = useId();
  return (
    <div className="account-menu-group" role="group" aria-labelledby={heading}>
      <div className="account-menu-theme" id={heading}>
        外观
      </div>
      {choices.map(([value, text, Icon]) => (
        <MenuItem key={value} checked={preference === value} onClick={() => theme.save(value)}>
          <Icon size={16} aria-hidden="true" />
          {text}
        </MenuItem>
      ))}
    </div>
  );
}
