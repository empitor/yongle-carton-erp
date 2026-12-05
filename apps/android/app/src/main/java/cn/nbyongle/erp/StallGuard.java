package cn.nbyongle.erp;

import java.io.Closeable;
import java.io.IOException;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/**
 * 看着一件可能卡住的读写（别的应用的内容提供者读一份卡住，会把调用的线程一直堵着）：放到单独的线程上做，调用的线程等它；
 * 做的那边每有进展调 progress，连续 limit 毫秒没进展就放弃——关掉登记的流（卡在读上的多半会因此出错退出）、抛 Stalled，
 * 那条线程不再管（它之后再调 progress 会抛 CancellationException 停下）。总时长不设上限，只看有没有进展。
 * 每件事用一个新的 StallGuard。纯 Java，时钟从参数传入，在 JVM 里测（StallGuardTest）。
 */
final class StallGuard {
    /** 连续多久没进展算卡住 */
    static final long STALL_MS = 30_000;
    /** 等的线程隔多久看一次有没有进展 */
    static final long POLL_MS = 1_000;

    /** 连续 limit 毫秒没进展，已放弃 */
    static final class Stalled extends Exception {
        private static final long serialVersionUID = 1L;

        Stalled(long limit) {
            super("连续 " + limit + " 毫秒没有进展");
        }
    }

    private final long limit;
    private final long poll;
    private final LongSupplier clock;
    private final List<Closeable> toClose = new CopyOnWriteArrayList<>();
    private volatile long lastProgress;
    private volatile boolean abandoned;

    StallGuard(long limit, long poll, LongSupplier clock) {
        this.limit = limit;
        this.poll = poll;
        this.clock = clock;
    }

    /** 纯规则：上次进展到现在满没满 limit 毫秒 */
    static boolean stalled(long now, long lastProgress, long limit) {
        return now - lastProgress >= limit;
    }

    /** 做的那边：有进展了（读到了新数据、过了一步）。已经放弃了就抛 CancellationException，让它停下 */
    void progress() {
        if (abandoned) throw new CancellationException("已放弃");
        lastProgress = clock.getAsLong();
    }

    /** 做的那边：放弃时要关掉的流；登记时已经放弃了就马上关 */
    void closeOnAbandon(Closeable stream) {
        toClose.add(stream);
        if (abandoned) close(stream);
    }

    /** 在名为 name 的新线程上做 task 并等它：做完返回结果（它抛的运行时异常原样抛出）；连续 limit 毫秒没进展就放弃、抛 Stalled */
    <T> T run(Supplier<T> task, String name) throws Stalled {
        lastProgress = clock.getAsLong();
        FutureTask<T> future = new FutureTask<>(task::get);
        Thread thread = new Thread(future, name);
        thread.setDaemon(true);
        thread.start();
        while (true) {
            try {
                return future.get(poll, TimeUnit.MILLISECONDS);
            } catch (TimeoutException e) {
                if (stalled(clock.getAsLong(), lastProgress, limit)) throw abandon();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw abandon();
            } catch (ExecutionException e) {
                throw rethrown(e.getCause());
            }
        }
    }

    private Stalled abandon() {
        abandoned = true;
        for (Closeable stream : toClose) close(stream);
        return new Stalled(limit);
    }

    /** task 是 Supplier，抛出来的只会是运行时异常或 Error */
    private static RuntimeException rethrown(Throwable cause) {
        if (cause instanceof Error error) throw error;
        return (RuntimeException) cause;
    }

    private static void close(Closeable stream) {
        try {
            stream.close();
        } catch (IOException | RuntimeException e) {
            // 关的是已经放弃的那一份的流：关不上也不影响别的，那条线程不再管
        }
    }
}
