// 主窗口和网页弹出的新窗口：建窗口、按网址分流放行导航和新窗口、交给浏览器、按加载结果切到离线页、
// 离线页到点自动重试、显示、点 × 收进托盘。导航规则和加载结果放在一起：“重试”要重新加载主窗口，
// 加载结果又要导航主窗口，拆开就成了互相引用。

use std::sync::atomic::{AtomicUsize, Ordering};

use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
};
use tauri_plugin_opener::OpenerExt;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller, ICoreWebView2Settings4,
};
use windows_core::{Interface, BOOL};

use crate::config::AppConfig;
use crate::loading::{self, Next, Outcome};
use crate::notice::{self, Kind, TITLE};
use crate::report::{note, report};
use crate::retry::Retry;
use crate::route::{route, Route, BLANK};
use crate::{capsule, pages, permission, popup, splash};

/// 主窗口的标签
pub const MAIN: &str = "main";
const MAIN_SIZE: (f64, f64) = (1280.0, 800.0);
const MIN_SIZE: (f64, f64) = (960.0, 600.0);

fn home(app: &AppHandle) -> Url {
    app.state::<AppConfig>().erp_url.clone()
}

/// 主窗口直接加载 ERP、先不显示；加载的结果（loading.rs）决定切不切离线页、启动画面什么时候收尾
pub fn build_main(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(home(app)))
        .title(TITLE)
        .inner_size(MAIN_SIZE.0, MAIN_SIZE.1)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .center()
        // 屏幕比窗口小（如 1366×768）时缩到屏幕里，标题栏不跑到屏幕外
        .prevent_overflow()
        .visible(false);
    let window = with_policy(app, builder).build()?;
    let handle = app.clone();
    loading::watch(&window, move |url, outcome| {
        after_load(&handle, url.as_ref(), outcome)
    })?;
    // 开不了只是不问保存密码：记一笔，程序照常起来
    report(app, "打开密码保存", save_passwords(&window));
    // 挂不上只是接连下载第二份时要人点允许：记一笔，程序照常起来
    report(
        app,
        "挂上权限询问事件",
        permission::watch(&window, home(app)),
    );
    webview_visible(&window, false);
    Ok(window)
}

/// 告诉 WebView2 主窗口现在看不看得见：建好时（窗口还藏着）设成看不见，露出来（show）时设成看得见。
/// 窗口藏着建、之后只显示窗口的话，WebView2 一直当自己没显示过，登录后的“保存密码？”提示
/// 没有归属窗口、摆到屏幕左上角外面；再设一次看得见就摆在主窗口右上角。设失败只记日志
fn webview_visible(window: &WebviewWindow, visible: bool) {
    let app = window.app_handle().clone();
    let result = window.with_webview(move |webview| {
        // SAFETY: controller 是 Tauri 交来的、活着的 WebView2
        let result = unsafe { webview.controller().SetIsVisible(visible) };
        report(&app, "设置网页可见", result);
    });
    report(window.app_handle(), "设置网页可见", result);
}

/// 打开 WebView2 自己的密码保存（和 Edge 一样：登录后问要不要保存，下次打开自动填上；
/// 存在这台电脑这个 Windows 账号下）。外壳只开这个开关，不经手密码。
/// WebView2 默认关着；同一个配置（profile）的窗口共用这个值、设了马上生效，所以网页弹出的新窗口不用另设。
/// 在主线程上调时立刻设好（建好主窗口后马上调，登录页还没出来）
fn save_passwords(window: &WebviewWindow) -> tauri::Result<()> {
    let app = window.app_handle().clone();
    window.with_webview(move |webview| {
        let result = autosave_outcome(enable_autosave(&webview.controller()));
        report(&app, "打开密码保存", result);
    })
}

/// 设成开着，再读回来
fn enable_autosave(controller: &ICoreWebView2Controller) -> windows_core::Result<bool> {
    let mut on = BOOL::default();
    // SAFETY: controller 是 Tauri 交来的、活着的 WebView2；出参是局部变量。
    // 这个开关在第四版设置接口上（运行库太旧没有就报错、记日志）
    unsafe {
        let settings = controller
            .CoreWebView2()?
            .Settings()?
            .cast::<ICoreWebView2Settings4>()?;
        settings.SetIsPasswordAutosaveEnabled(true)?;
        settings.IsPasswordAutosaveEnabled(&mut on)?;
    }
    Ok(on.as_bool())
}

/// 读回开着才算成功；读回关着、设或读出错都要记日志
fn autosave_outcome(read_back: windows_core::Result<bool>) -> Result<(), String> {
    match read_back {
        Ok(true) => Ok(()),
        Ok(false) => Err("设了以后读回来还是关着".into()),
        Err(error) => Err(error.to_string()),
    }
}

fn after_load(app: &AppHandle, url: Option<&Url>, outcome: Outcome) {
    match loading::next(url, &home(app), outcome) {
        Next::Ready => {
            app.state::<Retry>().succeeded();
            reveal(app);
        }
        Next::Offline => {
            go(app, pages::offline_url());
            reveal(app);
            retry_later(app);
        }
        Next::Home => go(app, home(app)),
        Next::Stay => {}
    }
}

/// 启动画面还在就让它收尾、露出主窗口（不在就什么都不做）
fn reveal(app: &AppHandle) {
    let handle = app.clone();
    splash::finish(app, move || show_main(&handle));
}

/// 落到离线页后隔一阵（retry.rs 定多久）自己重新加载 ERP，窗口藏在托盘里也照样试。
/// 到点时又排了新定时（代号变了），或主窗口已经不在离线页（人点了“重试”、托盘“重新载入”、唤起时重载成功），
/// 就什么都不做。再失败时 after_load 照常排下一次。失败本来就由 loading.rs 记日志，这里不另记
fn retry_later(app: &AppHandle) {
    let (ticket, wait) = app.state::<Retry>().failed();
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(wait);
        if !app.state::<Retry>().current(ticket) {
            return;
        }
        if let Some(window) = app.get_webview_window(MAIN) {
            let home = home(&app);
            if offline(&window, &home) {
                report(&app, "重新加载 ERP", window.navigate(home));
            }
        }
    });
}

/// 主窗口停在外壳自带的页面上（主窗口里只会是离线页）
fn offline(window: &WebviewWindow, home: &Url) -> bool {
    window
        .url()
        .is_ok_and(|url| route(&url, home) == Route::Local)
}

/// 让主窗口去某个网址。从新线程发出去，排到当前这个 WebView2 事件处理完之后（在事件里直接导航会重入）
fn go(app: &AppHandle, url: Url) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Some(window) = app.get_webview_window(MAIN) {
            report(&app, "打开页面", window.navigate(url));
        }
    });
}

/// 主窗口和网页弹出的窗口共用的设置：导航规则；关掉 Tauri 自己的拖放接管，
/// 让 ERP 网页的 HTML5 拖放（拖文件进上传区、排产板拖动）照常工作；和浏览器一样能用 Ctrl+滚轮、Ctrl± 缩放页面。
/// 关掉拖放接管后文件拖到页面上没有接收区的地方，WebView2 会去打开 file:///，导航规则按“别的协议”拦下。
fn with_policy<'a>(
    app: &AppHandle,
    builder: WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let nav_app = app.clone();
    let popup_app = app.clone();
    builder
        .disable_drag_drop_handler()
        .zoom_hotkeys_enabled(true)
        .on_navigation(move |url| allow_navigation(&nav_app, url))
        .on_new_window(move |url, features| new_window(&popup_app, url, features))
}

fn allow_navigation(app: &AppHandle, url: &Url) -> bool {
    match route(url, &home(app)) {
        Route::Inside | Route::Local => true,
        Route::Retry => {
            go(app, home(app));
            false
        }
        Route::Browser => {
            open_in_browser(app, url);
            false
        }
        // “重启更新”只在胶囊小窗里算数（capsule.rs），网页里出现这个链接什么都不做
        Route::Install | Route::Block => false,
    }
}

/// 网页要开新窗口（target=_blank、window.open）：站内的开一个同样规则的外壳窗口，站外的交给浏览器
fn new_window(
    app: &AppHandle,
    url: Url,
    features: NewWindowFeatures,
) -> NewWindowResponse<tauri::Wry> {
    match route(&url, &home(app)) {
        Route::Inside => match build_popup(app, features) {
            Ok(window) => NewWindowResponse::Create { window },
            Err(error) => {
                note(app, &format!("打开新窗口失败：{error}"));
                notice::tell_later(format!("新窗口打不开：{error}"), Kind::Warning);
                NewWindowResponse::Deny
            }
        },
        Route::Browser => {
            open_in_browser(app, &url);
            NewWindowResponse::Deny
        }
        Route::Local | Route::Retry | Route::Install | Route::Block => NewWindowResponse::Deny,
    }
}

#[expect(clippy::expect_used, reason = "about:blank 是常量，一定能解析")]
fn build_popup(app: &AppHandle, features: NewWindowFeatures) -> tauri::Result<WebviewWindow> {
    static COUNT: AtomicUsize = AtomicUsize::new(0);
    let label = format!("popup-{}", COUNT.fetch_add(1, Ordering::Relaxed));
    let blank = Url::parse(BLANK).expect("空白页地址写错了");
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(blank))
        .window_features(features)
        .title(TITLE);
    let popup = with_policy(app, builder).build()?;
    // 收尾事件挂不上只是少了自动关窗：记一笔，窗口照常给网页用（返回错误会留下一个没人管的空窗口）
    report(app, "挂上新窗口的收尾事件", popup::watch(&popup));
    report(
        app,
        "挂上权限询问事件",
        permission::watch(&popup, home(app)),
    );
    Ok(popup)
}

fn open_in_browser(app: &AppHandle, url: &Url) {
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        note(app, &format!("交给浏览器失败：{url}：{error}"));
        notice::tell_later(
            format!("没能用系统浏览器打开这个网址：\n{url}\n\n请检查电脑的默认浏览器设置。"),
            Kind::Warning,
        );
    }
}

/// 托盘“重新载入”：停在站内的就重新载入当前页，否则（离线页）重新加载 ERP 首页；然后显示窗口
pub fn reload(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    let home = home(app);
    let on_erp = window
        .url()
        .is_ok_and(|url| route(&url, &home) == Route::Inside);
    let result = if on_erp {
        window.reload()
    } else {
        window.navigate(home)
    };
    report(app, "重新载入", result);
    show(app, &window);
}

/// 从托盘、再次启动唤起主窗口：停在离线页就顺手再加载一次 ERP（网可能已经好了）
pub fn restore(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    let home = home(app);
    if offline(&window, &home) {
        report(app, "重新加载 ERP", window.navigate(home));
    }
    show(app, &window);
}

/// 显示主窗口、切到前台
pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        show(app, &window);
    }
}

/// 标题栏上的更新胶囊（下载好新版本才有）跟着露出来，再把主窗口切到前台
fn show(app: &AppHandle, window: &WebviewWindow) {
    report(app, "恢复窗口", window.unminimize());
    report(app, "显示窗口", window.show());
    webview_visible(window, true);
    capsule::follow(window);
    report(app, "切到前台", window.set_focus());
}

/// 点主窗口的 × 只是收进托盘（更新胶囊一起藏起）；网页弹出的窗口照常关闭。
/// 收进托盘时 WebView2 也设成看不见：网页的 document.visibilityState 跟着变成 hidden，
/// 服务器升级后网页就能在托盘里自己刷新（网页那头的判断在 ERP 的 modules/core/web/server-upgrade.ts）；
/// 唤起时 show 再设回看得见
pub fn hide_on_close(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if window.label() == MAIN {
            api.prevent_close();
            let app = window.app_handle();
            report(app, "收进托盘", window.hide());
            if let Some(main) = app.get_webview_window(MAIN) {
                webview_visible(&main, false);
            }
            capsule::hide(app);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_saving_counts_as_on_only_when_it_reads_back_on() {
        assert_eq!(autosave_outcome(Ok(true)), Ok(()));
        assert_eq!(
            autosave_outcome(Ok(false)),
            Err("设了以后读回来还是关着".into())
        );
        // 运行库太旧、没有第四版设置接口时 cast 报 E_NOINTERFACE
        let missing =
            windows_core::Error::from_hresult(windows_core::HRESULT(0x8000_4002_u32 as i32));
        assert_eq!(
            autosave_outcome(Err(missing.clone())),
            Err(missing.to_string())
        );
    }
}
