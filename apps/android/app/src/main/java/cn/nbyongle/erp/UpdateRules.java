package cn.nbyongle.erp;

/**
 * 纯规则：应用内更新什么时候查清单、查到新版什么时候弹。时间都是手机的墙上时间（毫秒），从参数传入，记下的时间 0 = 没记过。
 * 手机时间可能被往回（或往前）调：“隔了多久”按两个时间差的绝对值算，差满一天就算到了，不会因为现在比记下的早而永远不查不弹，
 * 也不会因为对时往回拨了几秒就马上再查再弹。只引 JDK，在 JVM 里测（UpdateRulesTest）。
 */
final class UpdateRules {
    /** 两次检查之间、点“稍后”之后至少隔多久 */
    static final long DAY_MS = 24L * 60 * 60 * 1000;

    private UpdateRules() {
    }

    /**
     * 现在该不该查：冷启动总是查；上回弹的卡片没答（稍后、下载并安装都没点）就没了（Activity 重建、进程被收回）也马上查；
     * 别的时候距上次检查满一天才查
     */
    static boolean shouldCheck(boolean coldStart, boolean unanswered, long now, long lastCheck) {
        return coldStart || unanswered || dayPassed(now, lastCheck);
    }

    /** 查到能用的新版该不该弹：没点过“稍后”，或点“稍后”已满一天（冷启动也照这条） */
    static boolean shouldOffer(long now, long laterAt) {
        return laterAt == 0 || dayPassed(now, laterAt);
    }

    private static boolean dayPassed(long now, long since) {
        return Math.abs(now - since) >= DAY_MS;
    }
}
