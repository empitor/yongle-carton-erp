// 应用内更新（Tauri 官方 Updater）：读版本清单 → 有新版就在后台下载并按公钥核对签名 → 放进 Updates.ready，
// 再调入口给的函数（在标题栏上贴“重启更新”胶囊）。自动检查和托盘“检查更新”走同一条路、共用 busy：
// - 自动：程序起来后等 FIRST_CHECK 查一次，之后每 EVERY 查一次；没新版、查不到、出错都只记日志，不弹框。
// - 托盘：没新版、出错弹框说明；有新版（早就下好或这次刚下好）只弹“确定”提示，告诉人点胶囊安装，不问装不装：
//   下载要等一阵，问话框会抢前台，人正在打字时按到 Y 就成了“是”。
// - 点胶囊：问要不要现在关掉程序安装（人刚点的，马上弹）。这是唯一问“是 / 否”的地方。
// 选“是”马上交给安装器（装完带着这次的参数重新打开）；选“否”就等从托盘“退出”时再装（装完不重开）。
// 点 × 仍只是收进托盘。清单地址和公钥从安装目录的设置里读（没配时不查，托盘里也没有这一项）。
// 检查失败不影响打开 ERP。弹框会挡住线程，所以查、问、下载、安装都在后台线程里做。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime};

use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

use crate::autostart;
use crate::config::AppConfig;
use crate::notice::{self, Kind};
use crate::report::note;

/// 查清单、下载安装包各最多等这么久（服务器挂起时不一直等）
const TIMEOUT: Duration = Duration::from_secs(120);
/// 程序起来后等这么久再自动查第一次（先让主窗口把 ERP 加载好）；开机自启的那次也查
const FIRST_CHECK: Duration = Duration::from_secs(15);
/// 之后每隔这么久自动查一次（程序常年挂在托盘里）
const EVERY: Duration = Duration::from_secs(24 * 60 * 60);
/// 每隔这么久看一眼到没到 EVERY：电脑睡眠时线程的等待不走（Windows 8 起），
/// 只靠睡够 24 小时会拖得远超一天，所以按墙上时间算
const TICK: Duration = Duration::from_secs(30 * 60);
const BUSY: &str = "正在检查或下载更新，请稍候。";

/// 新版本下载好以后调的函数，参数是新版本号
type OnReady = Box<dyn Fn(&AppHandle, &str) + Send + Sync>;

/// 更新的状态，交给 Tauri 托管
pub struct Updates {
    /// 下载好、校验过，等安装的新版本
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    /// 正在查、下载、弹着提示，或点胶囊后问着“现在安装吗”：这时自动检查跳过这一次，托盘“检查更新”、点胶囊只提示一句
    busy: AtomicBool,
    on_ready: OnReady,
}

/// 谁要查：自动的只记日志，托盘的要把结果告诉人
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum By {
    Timer,
    Tray,
}

/// 查的结果
#[derive(Debug, PartialEq, Eq)]
enum Found {
    Latest,
    /// 早就下好、还没装的新版本号
    Waiting(String),
    /// 这次刚下好的新版本号
    Downloaded(String),
}

/// 查完之后怎么告诉人
#[derive(Debug, PartialEq, Eq)]
enum Reply {
    /// 什么都不说（胶囊已经在标题栏上提醒着）
    Silent,
    /// 只记日志
    Note(String),
    /// 弹只有“确定”的框说一声
    Tell(String),
    /// 记日志，再弹框说明原因
    Warn(String),
}

impl Updates {
    /// on_ready：新版本下载好、核对过签名之后调（入口装配成显示标题栏胶囊）
    pub fn new<F: Fn(&AppHandle, &str) + Send + Sync + 'static>(on_ready: F) -> Self {
        Self {
            ready: Mutex::default(),
            busy: AtomicBool::default(),
            on_ready: Box::new(on_ready),
        }
    }

    /// 锁坏了（拿着锁的线程 panic 过）也照样取里面的数据：里面只是一个可有可无的安装包
    fn ready(&self) -> MutexGuard<'_, Option<(Update, Vec<u8>)>> {
        self.ready.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// 下载好的新版本号
    fn ready_version(&self) -> Option<String> {
        self.ready()
            .as_ref()
            .map(|(update, _)| update.version.clone())
    }

    /// 有下载好的新版本就交给安装器：插件拉起安装器后自己结束进程，不会回到这里。
    /// reopen 为真时装完由安装器带着这次的命令行参数重新打开程序。
    /// 没有新版本返回 Ok；没装上返回原因，安装包留着下次再试
    fn install(&self, reopen: bool) -> Result<(), String> {
        match self.ready().as_ref() {
            Some((update, bytes)) => update
                .clone()
                .restart_after_install(reopen)
                .install(bytes)
                .map_err(|e| explain(&e)),
            None => Ok(()),
        }
    }
}

/// 自动检查（入口在启动时调一次）：没配更新地址就不查
pub fn schedule(app: &AppHandle) {
    if app.state::<AppConfig>().update.is_none() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || keep_checking(&app));
}

/// 等 FIRST_CHECK 查第一次，之后按墙上时间每 EVERY 查一次，一直到程序退出
fn keep_checking(app: &AppHandle) {
    std::thread::sleep(FIRST_CHECK);
    let mut last = SystemTime::now();
    run(app, By::Timer);
    loop {
        std::thread::sleep(TICK);
        let now = SystemTime::now();
        if due(last, now) {
            last = now;
            run(app, By::Timer);
        }
    }
}

/// 上次自动查在 last、现在是 now，到没到再查的时候。时钟被往回调过（now 比 last 早）也算到了，免得一直不查
fn due(last: SystemTime, now: SystemTime) -> bool {
    match now.duration_since(last) {
        Ok(gone) => gone >= EVERY,
        Err(_) => true,
    }
}

/// 托盘“检查更新”
pub fn check(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || run(&app, By::Tray));
}

/// 查一次、下载、告诉人（自动和托盘共用）。正在查、下载或问着的时候，托盘的提示一句，自动的跳过这次
fn run(app: &AppHandle, by: By) {
    let updates = app.state::<Updates>();
    if updates.busy.swap(true, Ordering::SeqCst) {
        if by == By::Tray {
            notice::tell(BUSY, Kind::Info);
        }
        return;
    }
    let found = tauri::async_runtime::block_on(find_and_download(app));
    if let Ok(Found::Downloaded(version)) = &found {
        (updates.on_ready)(app, version);
    }
    match reply(by, found) {
        Reply::Silent => {}
        Reply::Note(text) => note(app, &text),
        Reply::Tell(text) => notice::tell(&text, Kind::Info),
        Reply::Warn(text) => {
            note(app, &text);
            notice::tell(&text, Kind::Warning);
        }
    }
    // 提示完才算结束，免得同时弹出两个框
    updates.busy.store(false, Ordering::SeqCst);
}

/// 自动检查不弹任何框；托盘的说结果，有新版只告诉人点胶囊安装，不问装不装
fn reply(by: By, found: Result<Found, String>) -> Reply {
    match (by, found) {
        (By::Timer, Ok(Found::Latest)) => Reply::Note("自动检查更新：已经是最新版本".into()),
        (By::Timer, Ok(Found::Waiting(_))) => Reply::Silent,
        (By::Timer, Ok(Found::Downloaded(version))) => {
            Reply::Note(format!("自动检查更新：新版本 {version} 已下载并核对过签名"))
        }
        (By::Timer, Err(message)) => Reply::Note(format!("自动检查更新没成功：{message}")),
        (By::Tray, Ok(Found::Latest)) => Reply::Tell("已经是最新版本。".into()),
        (By::Tray, Ok(Found::Waiting(version) | Found::Downloaded(version))) => {
            Reply::Tell(ready_notice(&version))
        }
        (By::Tray, Err(message)) => Reply::Warn(format!("检查更新没成功：{message}")),
    }
}

/// 托盘“检查更新”查到新版时的提示（只有“确定”）
fn ready_notice(version: &str) -> String {
    format!(
        "新版本 {version} 已下载并核对过签名。\n\n打开甬勒ERP 窗口，点标题栏上的“重启更新”就安装；不点就等从托盘“退出”时自动安装。"
    )
}

/// 已经下好就直接用；否则查、有新版就下载（不问）
async fn find_and_download(app: &AppHandle) -> Result<Found, String> {
    let updates = app.state::<Updates>();
    if let Some(version) = updates.ready_version() {
        return Ok(Found::Waiting(version));
    }
    let Some(update) = find_update(app).await? else {
        return Ok(Found::Latest);
    };
    // download 会按公钥核对签名，对不上就报错、不留安装包
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| explain(&e))?;
    let version = update.version.clone();
    *updates.ready() = Some((update, bytes));
    Ok(Found::Downloaded(version))
}

/// 按配置的清单地址和公钥查有没有新版本
async fn find_update(app: &AppHandle) -> Result<Option<Update>, String> {
    let config = app.state::<AppConfig>();
    let source = config.update.as_ref().ok_or("这个版本没有配置更新地址")?;
    let updater = app
        .updater_builder()
        .endpoints(vec![source.manifest.clone()])
        .and_then(|b| b.pubkey(source.pubkey.clone()).timeout(TIMEOUT).build())
        .map_err(|e| explain(&e))?;
    updater.check().await.map_err(|e| explain(&e))
}

/// 装完重新打开的程序会带着这次的命令行参数：这次是开机自启拉起的（带 --autostart），
/// 重开后也安静地待在托盘里，问话要如实说
fn after_install(at_login: bool) -> &'static str {
    if at_login {
        "装完程序回到托盘，点托盘图标打开"
    } else {
        "装完自动重新打开"
    }
}

fn reopened() -> &'static str {
    after_install(autostart::at_login(std::env::args()))
}

/// 点标题栏胶囊问的
fn capsule_question(version: &str, reopened: &str) -> String {
    format!(
        "新版本 {version} 已下载并核对过签名。\n\n现在关闭甬勒ERP 安装吗？没保存的内容会丢失，{reopened}。选“否”就等从托盘“退出”时再装，装完不自动打开。"
    )
}

/// 点了标题栏的胶囊：问要不要现在关掉程序安装；正在查、下载或问着时只提示一句
pub fn confirm(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let updates = app.state::<Updates>();
        if updates.busy.swap(true, Ordering::SeqCst) {
            notice::tell(BUSY, Kind::Info);
            return;
        }
        if let Some(version) = updates.ready_version() {
            ask_install(&app, &capsule_question(&version, reopened()));
        }
        updates.busy.store(false, Ordering::SeqCst);
    });
}

/// 问“是 / 否”（只有点胶囊时问），选“是”就马上交给安装器；没装上说明原因，安装包留着
fn ask_install(app: &AppHandle, question: &str) {
    if !notice::ask(question) {
        return;
    }
    if let Err(message) = app.state::<Updates>().install(true) {
        note(app, &format!("安装新版本没成功：{message}"));
        notice::tell(
            &format!("新版本没装上：{message}\n\n安装包留着，下次从托盘“退出”时再试。"),
            Kind::Warning,
        );
    }
}

/// 托盘“退出”：有下载好的新版本就交给安装器（安装器启动后程序自己退出；退出就是退出，装完不重开），
/// 否则直接退出。没装上就说明原因（只有“确定”），然后照常退出；安装包只在内存里，退出就没了，
/// 下次打开后自动检查会重新下载
pub fn quit(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(message) = app.state::<Updates>().install(false) {
            note(&app, &format!("安装新版本没成功：{message}"));
            notice::tell(&quit_failure(&message), Kind::Warning);
        }
        app.exit(0);
    });
}

/// 退出时没装上的说明
fn quit_failure(message: &str) -> String {
    format!(
        "新版本没装上：{message}\n\n甬勒ERP 照常退出，现在的版本不受影响。下载好的安装包没有保留，下次打开后会自动重新下载，下好后标题栏上会出现“重启更新”。"
    )
}

/// 插件常见的报错说成中文，其余附上原文
fn explain(error: &Error) -> String {
    match error {
        Error::Reqwest(_) | Error::Network(_) => "连不上更新服务器，请检查网络".into(),
        Error::ReleaseNotFound | Error::Serialization(_) => "更新服务器上的版本清单读不出来".into(),
        Error::TargetNotFound(_) | Error::TargetsNotFound(_) => {
            "版本清单里没有 Windows（windows-x86_64）的安装包".into()
        }
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => "安装包的签名对不上，已经丢弃".into(),
        Error::InsecureTransportProtocol => "更新地址必须是 HTTPS".into(),
        other => format!("更新出错（{other}）"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn common_updater_errors_are_explained_in_chinese() {
        assert_eq!(
            explain(&Error::Network("timed out".into())),
            "连不上更新服务器，请检查网络"
        );
        assert_eq!(
            explain(&Error::InsecureTransportProtocol),
            "更新地址必须是 HTTPS"
        );
        assert_eq!(
            explain(&Error::MissingSignedVersion),
            "安装包的签名对不上，已经丢弃"
        );
        assert_eq!(
            explain(&Error::TargetNotFound("windows-x86_64".into())),
            "版本清单里没有 Windows（windows-x86_64）的安装包"
        );
    }

    #[test]
    fn other_errors_keep_their_original_text() {
        assert_eq!(
            explain(&Error::EmptyEndpoints),
            "更新出错（Updater does not have any endpoints set.）"
        );
    }

    #[test]
    fn a_run_started_at_login_is_told_it_reopens_in_the_tray() {
        assert_eq!(after_install(true), "装完程序回到托盘，点托盘图标打开");
        assert_eq!(after_install(false), "装完自动重新打开");
    }

    #[test]
    fn automatic_checks_never_pop_up_a_box() {
        for found in [
            Ok(Found::Latest),
            Ok(Found::Waiting("0.2.0".into())),
            Ok(Found::Downloaded("0.2.0".into())),
            Err("连不上更新服务器，请检查网络".into()),
        ] {
            let said = reply(By::Timer, found);
            assert!(matches!(said, Reply::Silent | Reply::Note(_)), "{said:?}");
        }
        assert_eq!(
            reply(By::Timer, Err("连不上更新服务器，请检查网络".into())),
            Reply::Note("自动检查更新没成功：连不上更新服务器，请检查网络".into())
        );
    }

    #[test]
    fn the_tray_check_tells_the_result_and_never_asks_whether_to_install() {
        assert_eq!(
            reply(By::Tray, Ok(Found::Latest)),
            Reply::Tell("已经是最新版本。".into())
        );
        for found in [
            Found::Downloaded("0.2.0".into()),
            Found::Waiting("0.2.0".into()),
        ] {
            assert_eq!(
                reply(By::Tray, Ok(found)),
                Reply::Tell(ready_notice("0.2.0"))
            );
        }
        assert!(ready_notice("0.2.0").starts_with("新版本 0.2.0 已下载并核对过签名。"));
        assert!(ready_notice("0.2.0").contains("点标题栏上的“重启更新”就安装"));
        assert_eq!(
            reply(By::Tray, Err("更新地址必须是 HTTPS".into())),
            Reply::Warn("检查更新没成功：更新地址必须是 HTTPS".into())
        );
    }

    #[test]
    fn a_failed_install_at_quit_says_it_downloads_again_by_itself() {
        let text = quit_failure("安装器没启动");
        assert!(text.starts_with("新版本没装上：安装器没启动"));
        assert!(text.contains("下次打开后会自动重新下载，下好后标题栏上会出现“重启更新”"));
        assert!(!text.contains("检查更新"));
    }

    #[test]
    fn automatic_checks_come_back_a_day_later_by_the_wall_clock() {
        let last = SystemTime::UNIX_EPOCH + Duration::from_secs(1_795_163_405);
        assert!(!due(last, last + TICK));
        assert!(!due(last, last + EVERY - Duration::from_secs(1)));
        assert!(due(last, last + EVERY));
        assert!(due(last, last + EVERY * 3));
        // 时钟被往回调了
        assert!(due(last, last - Duration::from_secs(60)));
    }

    #[test]
    fn the_capsule_question_warns_about_unsaved_work() {
        let question = capsule_question("0.2.0", after_install(false));
        assert!(question.starts_with("新版本 0.2.0 已下载并核对过签名。"));
        assert!(question.contains("现在关闭甬勒ERP 安装吗？没保存的内容会丢失，装完自动重新打开。"));
        let at_login = capsule_question("0.2.0", after_install(true));
        assert!(at_login.contains("装完程序回到托盘，点托盘图标打开。"));
    }
}
