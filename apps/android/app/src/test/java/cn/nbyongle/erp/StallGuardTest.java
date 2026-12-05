package cn.nbyongle.erp;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.util.concurrent.CancellationException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.Test;

/**
 * 读卡住的超时：连续多久没进展算卡住；有进展就一直等；卡住就放弃、关流、那条线程之后再报进展会被打断。
 * 时钟是假的（由做事的那边拨），等的那边每 1 毫秒看一次，不靠真实时间长短判结果。
 */
public class StallGuardTest {
    private static final long LIMIT = 30_000;
    private final AtomicLong clock = new AtomicLong(1_000_000);

    private StallGuard guard() {
        return new StallGuard(LIMIT, 1, clock::get);
    }

    @Test
    public void stalledOnlyAfterTheWholeLimitWithoutProgress() {
        assertFalse(StallGuard.stalled(1_029_999, 1_000_000, LIMIT));
        assertTrue(StallGuard.stalled(1_030_000, 1_000_000, LIMIT));
    }

    @Test
    public void finishedTaskGivesItsResult() throws Exception {
        assertEquals("读好了", guard().run(() -> "读好了", "test-read"));
    }

    /** 总共花了远超 30 秒，但每次进展之间都不到 30 秒：照等，不放弃 */
    @Test
    public void slowButSteadyProgressIsNeverAbandoned() throws Exception {
        StallGuard guard = guard();
        String result = guard.run(() -> {
            for (int i = 0; i < 10; i++) {
                clock.addAndGet(LIMIT - 1);
                guard.progress();
            }
            return "慢慢读完";
        }, "test-read");
        assertEquals("慢慢读完", result);
    }

    /** 卡住满 30 秒：放弃、关掉登记的流；那条线程醒来再报进展会被打断，不再往下做 */
    @Test
    public void stuckTaskIsAbandonedAndItsStreamsClosed() throws Exception {
        StallGuard guard = guard();
        AtomicBoolean closed = new AtomicBoolean();
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch woke = new CountDownLatch(1);
        AtomicBoolean interrupted = new AtomicBoolean();
        assertThrows(StallGuard.Stalled.class, () -> guard.run(() -> {
            guard.closeOnAbandon(() -> closed.set(true));
            clock.addAndGet(LIMIT);
            awaitQuietly(release);
            try {
                guard.progress();
            } catch (CancellationException e) {
                interrupted.set(true);
            }
            woke.countDown();
            return "不会用到";
        }, "test-read"));
        assertTrue(closed.get());
        release.countDown();
        woke.await();
        assertTrue(interrupted.get());
    }

    /** 已经放弃后才登记的流：马上关 */
    @Test
    public void streamRegisteredAfterAbandoningIsClosedAtOnce() throws Exception {
        StallGuard guard = guard();
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch registered = new CountDownLatch(1);
        AtomicBoolean closed = new AtomicBoolean();
        assertThrows(StallGuard.Stalled.class, () -> guard.run(() -> {
            clock.addAndGet(LIMIT);
            awaitQuietly(release);
            guard.closeOnAbandon(() -> closed.set(true));
            registered.countDown();
            return "不会用到";
        }, "test-read"));
        release.countDown();
        registered.await();
        assertTrue(closed.get());
    }

    @Test
    public void exceptionsFromTheTaskComeThrough() {
        IllegalStateException thrown = assertThrows(IllegalStateException.class,
                () -> guard().run(() -> {
                    throw new IllegalStateException("读坏了");
                }, "test-read"));
        assertEquals("读坏了", thrown.getMessage());
    }

    private static void awaitQuietly(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
