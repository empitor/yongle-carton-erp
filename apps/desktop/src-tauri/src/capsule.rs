// 标题栏上的“重启更新”胶囊：新版本下载好后，在主窗口标题栏上、最小化按钮左边贴一个小窗，放 pages\update.html。
// 小窗无边框、背景透明、不进任务栏、不抢焦点，归主窗口所有（Windows 的 owned window：总在主窗口上面、
// 不压别的程序的窗口；主窗口最小化时系统把它一起藏起、还原时一起放出来）。
// 跟着主窗口：移动、改大小、最大化和还原、换屏幕或缩放比例变了就重新摆；主窗口收进托盘时藏起来，
// 露出来时（window.rs 的 show）跟着出来，主窗口还藏着（开机自启）时不露面。
// 点胶囊由导航规则拦下（route 的 Install），调入口给的函数。位置按 Tauri 给的主窗口外框、内容区、缩放比例和
// 是否最大化算；标题栏按钮的宽度按 Windows 标准宽度估。

use tauri::webview::NewWindowResponse;
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

use crate::report::{note, report};
use crate::route::{shell_page, Route};

const LABEL: &str = "update-capsule";
/// 小窗的标题（不显示；和主窗口的标题不同，免得按标题找主窗口时找到它）
const TITLE: &str = "甬勒ERP 更新";
/// 胶囊的大小（逻辑像素）：只在这里定义，页面里的胶囊占满小窗
const SIZE: (f64, f64) = (72.0, 22.0);
/// 标题栏右边最小化、最大化、关闭三个按钮的宽度：Windows 10、11 的标准宽度每个 46（逻辑像素）
const BUTTONS: f64 = 3.0 * 46.0;
/// 胶囊和最小化按钮之间留的空（逻辑像素）
const GAP: f64 = 8.0;

/// 主窗口此刻的样子（位置都是屏幕上的物理像素）
#[derive(Debug, Clone, Copy, PartialEq)]
struct Frame {
    visible: bool,
    minimized: bool,
    maximized: bool,
    /// 外框左上角：Windows 在左、右、下三边留着看不见的缩放边，最大化时四边都伸到屏幕外
    outer: (i32, i32),
    /// 内容区（网页）左上角
    inner: (i32, i32),
    /// 内容区的宽
    width: u32,
    scale: f64,
}

/// 胶囊该怎么摆
#[derive(Debug, Clone, Copy, PartialEq)]
enum Spot {
    /// 主窗口藏着（收进托盘、开机自启还没点开）：胶囊也藏起来
    Hide,
    /// 主窗口最小化了：不动它，系统已经把它和主窗口一起藏起，还原时一起放出来
    Leave,
    /// 摆到这里（左上角）并露出来
    Show(PhysicalPosition<i32>),
}

/// 主窗口是这个样子时胶囊怎么摆：标题栏里上下居中，右边离最小化按钮 GAP
fn spot(frame: &Frame) -> Spot {
    if !frame.visible {
        return Spot::Hide;
    }
    if frame.minimized {
        return Spot::Leave;
    }
    let px = |logical: f64| (logical * frame.scale).round() as i32;
    // 标题栏从外框顶上开始（上边没有看不见的缩放边）；最大化时外框伸出屏幕一圈缩放边，宽度和左边那圈一样
    let border = if frame.maximized {
        frame.inner.0 - frame.outer.0
    } else {
        0
    };
    let top = frame.outer.1 + border;
    let bar = frame.inner.1 - top;
    let right = frame.inner.0 + frame.width as i32;
    let x = right - px(BUTTONS) - px(GAP) - px(SIZE.0);
    let y = top + ((bar - px(SIZE.1)) / 2).max(0);
    Spot::Show(PhysicalPosition::new(x, y))
}

/// 主窗口的这几种变化要重新摆胶囊
fn moves(event: &WindowEvent) -> bool {
    matches!(
        event,
        WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
    )
}

/// 在主窗口标题栏上开胶囊（page 是胶囊页的地址），点了调 on_click；已经开着就只重新摆一次。
/// 主窗口藏着或最小化时先不露面，等它露出来再跟着出来
pub fn open<F: Fn() + Send + 'static>(
    main: &WebviewWindow,
    page: Url,
    on_click: F,
) -> tauri::Result<()> {
    if main.app_handle().get_webview_window(LABEL).is_none() {
        build(main, page, &frame_of(main)?, on_click)?;
        let followed = main.clone();
        main.on_window_event(move |event| {
            if moves(event) {
                follow(&followed);
            }
        });
    }
    follow(main);
    Ok(())
}

/// 建小窗：建时不取焦点，也不接受激活（点它时主窗口照样是前台）。Tauri 只有建窗口时能不激活地露出来，
/// 之后的 show 一律激活（见 follow），所以主窗口露着时（人可能正在打字）直接在标题栏上建好、露出来；
/// 主窗口藏着或最小化时先藏着建
fn build<F: Fn() + Send + 'static>(
    main: &WebviewWindow,
    page: Url,
    frame: &Frame,
    on_click: F,
) -> tauri::Result<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(main.app_handle(), LABEL, WebviewUrl::External(page))
        .title(TITLE)
        .parent(main)?
        .inner_size(SIZE.0, SIZE.1)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .on_navigation(move |url| navigate(url, &on_click))
        .on_new_window(|_, _| NewWindowResponse::Deny);
    match spot(frame) {
        Spot::Show(at) => {
            let at = at.to_logical::<f64>(frame.scale);
            builder.position(at.x, at.y).visible(true).build()
        }
        Spot::Hide | Spot::Leave => builder.visible(false).build(),
    }
}

/// 小窗里的导航：胶囊页本身放行；点了“重启更新”拦下、调 on_click；别处一律不去
fn navigate(url: &Url, on_click: &impl Fn()) -> bool {
    match shell_page(url) {
        Some(Route::Local) => true,
        Some(Route::Install) => {
            on_click();
            false
        }
        _ => false,
    }
}

/// 照主窗口现在的样子摆胶囊（没开过胶囊就什么都不做）
pub fn follow(main: &WebviewWindow) {
    let app = main.app_handle();
    let Some(capsule) = app.get_webview_window(LABEL) else {
        return;
    };
    match frame_of(main).map(|frame| spot(&frame)) {
        Ok(Spot::Hide) => report(app, "藏起更新胶囊", capsule.hide()),
        Ok(Spot::Leave) => {}
        Ok(Spot::Show(at)) => {
            // 先挪再定大小：挪到缩放比例不同的屏幕上时，系统按新比例改过一次大小
            report(app, "摆更新胶囊", capsule.set_position(at));
            report(
                app,
                "摆更新胶囊",
                capsule.set_size(LogicalSize::new(SIZE.0, SIZE.1)),
            );
            reveal(main, &capsule);
        }
        Err(error) => note(app, &format!("读主窗口的位置失败：{error}")),
    }
}

/// 藏着的胶囊露出来。Tauri 的 show 会激活它，所以露出来后把前台还给主窗口：这只发生在主窗口刚被人唤起、
/// 还原的时候（从托盘恢复、再次启动、从任务栏还原），主窗口本来就要到前台。最小化时系统替它藏起的不算藏着
fn reveal(main: &WebviewWindow, capsule: &WebviewWindow) {
    let app = main.app_handle();
    if capsule.is_visible().unwrap_or(true) {
        return;
    }
    report(app, "露出更新胶囊", capsule.show());
    report(app, "切回主窗口", main.set_focus());
}

/// 主窗口收进托盘：胶囊也藏起来（没开过胶囊就什么都不做）
pub fn hide(app: &AppHandle) {
    if let Some(capsule) = app.get_webview_window(LABEL) {
        report(app, "藏起更新胶囊", capsule.hide());
    }
}

fn frame_of(main: &WebviewWindow) -> tauri::Result<Frame> {
    let outer = main.outer_position()?;
    let inner = main.inner_position()?;
    Ok(Frame {
        visible: main.is_visible()?,
        minimized: main.is_minimized()?,
        maximized: main.is_maximized()?,
        outer: (outer.x, outer.y),
        inner: (inner.x, inner.y),
        width: main.inner_size()?.width,
        scale: main.scale_factor()?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 普通大小、100% 缩放：外框 (100, 50)，左边一圈 8 的边，标题栏 31 高，内容区宽 1264
    fn normal() -> Frame {
        Frame {
            visible: true,
            minimized: false,
            maximized: false,
            outer: (100, 50),
            inner: (108, 81),
            width: 1264,
            scale: 1.0,
        }
    }

    #[test]
    fn sits_left_of_the_minimize_button_in_the_middle_of_the_title_bar() {
        // 右边 108 + 1264 = 1372，减三个按钮 138、空 8、胶囊 72；(31 - 22) / 2 = 4
        assert_eq!(spot(&normal()), Spot::Show(PhysicalPosition::new(1154, 54)));
    }

    #[test]
    fn scales_with_the_screen() {
        // 150%：边 12，标题栏 45 高
        let frame = Frame {
            outer: (100, 50),
            inner: (112, 95),
            width: 1896,
            scale: 1.5,
            ..normal()
        };
        // 112 + 1896 - 207 - 12 - 108 = 1681；(45 - 33) / 2 = 6
        assert_eq!(spot(&frame), Spot::Show(PhysicalPosition::new(1681, 56)));
    }

    #[test]
    fn a_maximized_window_keeps_it_on_the_screen() {
        // 最大化：外框四边伸出屏幕 8，标题栏只露出 23 高
        let frame = Frame {
            maximized: true,
            outer: (-8, -8),
            inner: (0, 23),
            width: 1920,
            ..normal()
        };
        assert_eq!(spot(&frame), Spot::Show(PhysicalPosition::new(1702, 0)));
    }

    #[test]
    fn a_title_bar_lower_than_the_capsule_puts_it_at_the_top() {
        let frame = Frame {
            inner: (108, 66),
            ..normal()
        };
        assert_eq!(spot(&frame), Spot::Show(PhysicalPosition::new(1154, 50)));
    }

    #[test]
    fn hides_with_the_main_window_and_leaves_minimizing_to_windows() {
        let hidden = Frame {
            visible: false,
            ..normal()
        };
        assert_eq!(spot(&hidden), Spot::Hide);
        let minimized = Frame {
            minimized: true,
            outer: (-32000, -32000),
            ..normal()
        };
        assert_eq!(spot(&minimized), Spot::Leave);
        assert_eq!(
            spot(&Frame {
                visible: false,
                ..minimized
            }),
            Spot::Hide
        );
    }

    #[test]
    fn moving_resizing_and_rescaling_the_main_window_move_it() {
        assert!(moves(&WindowEvent::Moved(PhysicalPosition::new(0, 0))));
        assert!(moves(&WindowEvent::Resized(tauri::PhysicalSize::new(
            960, 600
        ))));
        assert!(!moves(&WindowEvent::Focused(true)));
    }
}
