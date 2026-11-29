package cn.nbyongle.erp;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 什么时候查更新、查到新版什么时候弹：冷启动、满一天、“稍后”一天内不弹、手机时间被调过 */
public class UpdateRulesTest {
    private static final long DAY = UpdateRules.DAY_MS;
    /** 2026-11-29 前后的某个时刻，只要远大于一天 */
    private static final long NOW = 1_795_000_000_000L;

    @Test
    public void coldStartAlwaysChecks() {
        assertTrue(UpdateRules.shouldCheck(true, false, NOW, NOW - 1));
        assertTrue(UpdateRules.shouldCheck(true, false, NOW, 0));
    }

    @Test
    public void backInFrontChecksOnlyAfterADay() {
        assertFalse(UpdateRules.shouldCheck(false, false, NOW, NOW - DAY + 1));
        assertTrue(UpdateRules.shouldCheck(false, false, NOW, NOW - DAY));
        assertTrue(UpdateRules.shouldCheck(false, false, NOW, 0));
    }

    @Test
    public void cardGoneWithoutAnAnswerChecksAgainRightAway() {
        assertTrue(UpdateRules.shouldCheck(false, true, NOW, NOW));
    }

    @Test
    public void newReleaseIsOfferedWhenLaterWasNeverPressed() {
        assertTrue(UpdateRules.shouldOffer(NOW, 0));
    }

    @Test
    public void laterHoldsTheCardBackForADay() {
        assertFalse(UpdateRules.shouldOffer(NOW, NOW));
        assertFalse(UpdateRules.shouldOffer(NOW, NOW - DAY + 1));
        assertTrue(UpdateRules.shouldOffer(NOW, NOW - DAY));
    }

    @Test
    public void clockTurnedBackFarDoesNotStopChecksOrOffers() {
        assertTrue(UpdateRules.shouldCheck(false, false, NOW - DAY, NOW));
        assertTrue(UpdateRules.shouldOffer(NOW - DAY, NOW));
    }

    @Test
    public void clockTurnedBackALittleCountsAsJustNow() {
        assertFalse(UpdateRules.shouldCheck(false, false, NOW - 5_000, NOW));
        assertFalse(UpdateRules.shouldOffer(NOW - 5_000, NOW));
    }
}
