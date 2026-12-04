// 网页要权限时 WebView2 弹的询问框：只替人答一种——ERP 站内的页面接连自动下载第二份文件
// （一次点击导出几份、第二份没有新的点击）。WebView2 默认对此弹“此网站尝试下载多个文件”，人不点允许第二份就不下，
// 站内的直接放行，和第一份一样存进“下载”。别的权限（麦克风、摄像头、定位等）和站外、外壳自带页面、
// 解析不了的网址一律不管，保持 WebView2 默认（该弹询问照常弹）。主窗口和网页弹出的新窗口都挂。

use tauri::{Manager, Url, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller, COREWEBVIEW2_PERMISSION_KIND,
    COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
};
use webview2_com::{take_pwstr, PermissionRequestedEventHandler};
use windows_core::PWSTR;

use crate::report::report;
use crate::route::{route, Route};

/// 这个网址（uri，请求权限的页面）要这种权限（kind），外壳要不要替人放行；不放行就是交给 WebView2 默认处理
fn allows(kind: COREWEBVIEW2_PERMISSION_KIND, uri: &str, home: &Url) -> bool {
    kind == COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS
        && Url::parse(uri).is_ok_and(|url| route(&url, home) == Route::Inside)
}

/// 给窗口的 WebView2 挂“要权限”事件（home 是 ERP 首页，按它认站内）。
/// 在主线程上调时立刻挂上；挂不上只是第二份下载照旧要人点允许，由调用方记一笔
pub fn watch(window: &WebviewWindow, home: Url) -> tauri::Result<()> {
    let app = window.app_handle().clone();
    window.with_webview(move |webview| {
        report(
            &app,
            "挂上权限询问事件",
            attach(&webview.controller(), home),
        );
    })
}

fn attach(controller: &ICoreWebView2Controller, home: Url) -> windows_core::Result<()> {
    let handler = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else {
            return Ok(());
        };
        let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
        let mut uri = PWSTR::null();
        // SAFETY: args 是这次事件给的、活着的参数；出参都是局部变量，网址的内存交给 take_pwstr 释放
        unsafe {
            args.PermissionKind(&mut kind)?;
            args.Uri(&mut uri)?;
        }
        if allows(kind, &take_pwstr(uri), &home) {
            // SAFETY: 同上，在事件处理里同步设好，WebView2 就不弹询问
            unsafe { args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)? };
        }
        Ok(())
    }));
    let mut token = 0;
    // SAFETY: controller 是 Tauri 交来的、活着的 WebView2；事件处理器由 COM 引用计数管着
    unsafe {
        controller
            .CoreWebView2()?
            .add_PermissionRequested(&handler, &mut token)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
        COREWEBVIEW2_PERMISSION_KIND_UNKNOWN_PERMISSION,
    };

    const DOWNLOADS: COREWEBVIEW2_PERMISSION_KIND =
        COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS;

    fn home() -> Url {
        Url::parse("https://erp.nbyongle.cn/").unwrap()
    }

    #[test]
    fn erp_pages_may_download_several_files_in_a_row() {
        for uri in [
            "https://erp.nbyongle.cn/",
            "https://erp.nbyongle.cn/#orders",
            "blob:https://erp.nbyongle.cn/4a5b6c",
        ] {
            assert!(allows(DOWNLOADS, uri, &home()), "{uri}");
        }
    }

    #[test]
    fn other_sites_the_shells_own_pages_and_bad_addresses_keep_the_prompt() {
        for uri in [
            "https://example.com/",
            "http://erp.nbyongle.cn/",
            "http://yl.localhost/index.html",
            "file:///C:/a.html",
            "",
            "不是网址",
        ] {
            assert!(!allows(DOWNLOADS, uri, &home()), "{uri}");
        }
    }

    #[test]
    fn other_permissions_are_left_to_webview2() {
        for kind in [
            COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
            COREWEBVIEW2_PERMISSION_KIND_CAMERA,
            COREWEBVIEW2_PERMISSION_KIND_UNKNOWN_PERMISSION,
        ] {
            assert!(
                !allows(kind, "https://erp.nbyongle.cn/", &home()),
                "{kind:?}"
            );
        }
    }
}
