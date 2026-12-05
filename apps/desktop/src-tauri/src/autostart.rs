// 开机自动启动（直接用 auto-launch，只在 Rust 里用，网页没有它的命令）：托盘菜单里的勾选项，默认不勾。
// 勾上时在当前用户的 Run 注册表项里登记“程序 --autostart”（值名是 productName），只登记到当前用户：
// 以管理员身份运行时也不写整台电脑的 HKLM（tauri-plugin-autostart 用的默认模式会先试 HKLM，按当前用户装的
// 安装包卸载时删不到，所以不用那个插件）。取消时 auto-launch 顺手试删 HKLM 里早先的登记，没权限就跳过。
// 带这个参数启动就安静地待在托盘里：不放启动画面、不弹主窗口，主窗口在后台加载好，点托盘图标马上出来。
// 卸载时安装包钩子删掉这条登记（installer-hooks.nsh）。登记用的 AutoLaunch 在启动时建好、交给 Tauri 托管。

use std::error::Error;
use std::io::ErrorKind;
use std::path::Path;

use auto_launch::{AutoLaunch, AutoLaunchBuilder, WindowsEnableMode};
use tauri::{AppHandle, Manager};

use crate::report::note;

/// 开机自启时带的参数，区分“开机自启”和“人点开的”
pub const ARG: &str = "--autostart";

/// 登记的内容：值名 name、启动命令“exe --autostart”（不加引号，带空格的目录 Windows 也能逐段找到）、只登记到当前用户
fn settings(name: &str, exe: &Path) -> AutoLaunchBuilder {
    let mut builder = AutoLaunchBuilder::new();
    builder
        .set_app_name(name)
        .set_app_path(&exe.display().to_string())
        .set_args(&[ARG])
        .set_windows_enable_mode(WindowsEnableMode::CurrentUser);
    builder
}

/// 启动时建好登记用的 AutoLaunch、交给 Tauri 托管（托盘建菜单前就要用）。
/// 程序是启动器（核心 dll 加载在它的进程里），所以登记的就是快捷方式指向的那个程序
pub fn setup(app: &AppHandle) -> Result<(), Box<dyn Error>> {
    let exe = std::env::current_exe()?;
    app.manage(settings(&app.package_info().name, &exe).build()?);
    Ok(())
}

/// 这次启动（或再次启动交来的命令行）是不是开机自启
pub fn at_login<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().any(|arg| arg.as_ref() == ARG)
}

/// 菜单的勾选框跟着系统里实际的登记走；读不出来就当没开（读不出的原因记一笔）
pub fn checked(app: &AppHandle) -> bool {
    shown(
        app.state::<AutoLaunch>()
            .is_enabled()
            .map_err(|e| e.to_string()),
        |e| note(app, &format!("读开机自启状态失败：{e}")),
    )
}

fn shown(enabled: Result<bool, String>, on_error: impl FnOnce(&str)) -> bool {
    enabled.unwrap_or_else(|error| {
        on_error(&error);
        false
    })
}

/// 点了菜单之后勾选框已经翻过来了：勾着就登记，没勾就删掉
pub fn apply(app: &AppHandle, checked: bool) -> Result<(), String> {
    let launch = app.state::<AutoLaunch>();
    let result = if checked {
        launch.enable()
    } else {
        removed(launch.disable())
    };
    result.map_err(|e| e.to_string())
}

/// 删的时候本来就没有登记（报“找不到”）也算删掉了（和 tauri-plugin-autostart 原来的处理一样）
fn removed(result: auto_launch::Result<()>) -> auto_launch::Result<()> {
    match result {
        Err(auto_launch::Error::Io(error)) if error.kind() == ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_launches_with_the_autostart_argument_count_as_login() {
        assert!(at_login([r"C:\甬勒ERP\甬勒ERP.exe", ARG]));
        assert!(!at_login([r"C:\甬勒ERP\甬勒ERP.exe"]));
        assert!(!at_login([
            r"C:\甬勒ERP\甬勒ERP.exe",
            "--autostart=1",
            "autostart"
        ]));
    }

    #[test]
    fn the_menu_shows_the_real_registration_and_unreadable_counts_as_off() {
        let mut errors = Vec::new();
        assert!(shown(Ok(true), |e| errors.push(e.to_string())));
        assert!(!shown(Ok(false), |e| errors.push(e.to_string())));
        assert!(!shown(Err("拒绝访问".into()), |e| errors.push(e.to_string())));
        assert_eq!(errors, ["拒绝访问"]);
    }

    #[test]
    fn registers_the_launcher_with_the_autostart_argument_for_the_current_user_only() {
        let exe = Path::new(r"C:\Users\张三\AppData\Local\甬勒ERP\甬勒ERP.exe");
        let built = settings("甬勒ERP", exe).build().unwrap();
        let expected = AutoLaunch::new(
            "甬勒ERP",
            r"C:\Users\张三\AppData\Local\甬勒ERP\甬勒ERP.exe",
            WindowsEnableMode::CurrentUser,
            &[ARG],
        );
        assert_eq!(built, expected);
    }

    #[test]
    fn removing_a_registration_that_is_not_there_counts_as_removed() {
        let missing = std::io::Error::from(ErrorKind::NotFound);
        assert!(removed(Err(auto_launch::Error::Io(missing))).is_ok());
        assert!(removed(Ok(())).is_ok());
        let denied = std::io::Error::from(ErrorKind::PermissionDenied);
        assert!(removed(Err(auto_launch::Error::Io(denied))).is_err());
    }
}
