// 离线页的自动重试：主窗口落到离线页后，外壳自己隔一阵重新加载 ERP，间隔递增（5、10、20、40 秒，之后每 60 秒），
// 托盘里藏着时也照样试，开机自启时网还没通也靠它恢复。这里只管间隔、连着失败几次、作废旧定时用的代号，
// 不碰主窗口（定时到点后去不去加载由 window.rs 定）。状态交给 Tauri 托管。

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::time::Duration;

/// 前几次失败后各等多久（秒）
const STEPS: [u64; 4] = [5, 10, 20, 40];
/// 再往后每次都等这么久（秒）
const CAP: u64 = 60;

/// 连着失败的次数和当前定时的代号。每排一次新定时就换代号，旧定时到点时代号对不上就什么都不做
#[derive(Default)]
pub struct Retry {
    failures: AtomicU32,
    ticket: AtomicU64,
}

impl Retry {
    /// 又落到离线页了：失败次数加一，换一个新代号；返回新代号和这次要等多久
    pub fn failed(&self) -> (u64, Duration) {
        let failures = self
            .failures
            .fetch_add(1, Ordering::SeqCst)
            .saturating_add(1);
        (self.renew(), delay(failures))
    }

    /// ERP 加载好了：次数清零，还在等的定时作废
    pub fn succeeded(&self) {
        self.failures.store(0, Ordering::SeqCst);
        self.renew();
    }

    /// 这个代号还是不是最新的那次定时
    pub fn current(&self, ticket: u64) -> bool {
        self.ticket.load(Ordering::SeqCst) == ticket
    }

    fn renew(&self) -> u64 {
        self.ticket.fetch_add(1, Ordering::SeqCst).wrapping_add(1)
    }
}

/// 连着失败 failures 次（从 1 数起）后等多久再试
fn delay(failures: u32) -> Duration {
    let index = usize::try_from(failures.saturating_sub(1)).unwrap_or(usize::MAX);
    Duration::from_secs(STEPS.get(index).copied().unwrap_or(CAP))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_grow_from_five_seconds_and_stop_at_a_minute() {
        let secs: Vec<u64> = (1..=7).map(|n| delay(n).as_secs()).collect();
        assert_eq!(secs, [5, 10, 20, 40, 60, 60, 60]);
        assert_eq!(delay(u32::MAX), Duration::from_secs(60));
    }

    #[test]
    fn each_failure_waits_longer_and_voids_the_previous_timer() {
        let retry = Retry::default();
        let (first, wait) = retry.failed();
        assert_eq!(wait, Duration::from_secs(5));
        assert!(retry.current(first));
        let (second, wait) = retry.failed();
        assert_eq!(wait, Duration::from_secs(10));
        assert!(!retry.current(first));
        assert!(retry.current(second));
    }

    #[test]
    fn a_successful_load_starts_over_and_voids_the_pending_timer() {
        let retry = Retry::default();
        retry.failed();
        let (pending, _) = retry.failed();
        retry.succeeded();
        assert!(!retry.current(pending));
        assert_eq!(retry.failed().1, Duration::from_secs(5));
    }
}
