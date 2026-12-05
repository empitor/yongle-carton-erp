package cn.nbyongle.erp;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Predicate;
import org.junit.Test;

/** 版本清单里的新版本能不能用、校验值怎么算 */
public class AppUpdaterTest {
    private static final String SHA = "a".repeat(64);
    /** 代替系统网络策略：正式版谁都不许明文，测试版只许本机 */
    private static final Predicate<String> RELEASE = host -> false;
    private static final Predicate<String> DEBUG = host -> host.equals("127.0.0.1") || host.equals("localhost");

    private static AppUpdater.Release release(int code, String url, String sha) {
        return new AppUpdater.Release(code, "0.2.0", url, sha, "");
    }

    @Test
    public void newerReleaseWithUrlAndChecksumIsOffered() {
        assertNull(AppUpdater.problemOf(release(2, "https://example.invalid/yongle-erp.apk", SHA), 1, RELEASE));
    }

    @Test
    public void sameOrOlderVersionIsNotOffered() {
        assertEquals("不比当前版本新", AppUpdater.problemOf(release(1, "https://example.invalid/a.apk", SHA), 1, RELEASE));
        assertEquals("不比当前版本新", AppUpdater.problemOf(release(1, "https://example.invalid/a.apk", SHA), 2, RELEASE));
    }

    @Test
    public void releaseWithoutChecksumOrWithOddUrlIsRefused() {
        assertEquals("缺校验值", AppUpdater.problemOf(release(2, "https://example.invalid/a.apk", ""), 1, RELEASE));
        assertEquals("缺校验值", AppUpdater.problemOf(release(2, "https://example.invalid/a.apk", "ABC"), 1, RELEASE));
        assertEquals("下载地址不对", AppUpdater.problemOf(release(2, "file:///sdcard/a.apk", SHA), 1, DEBUG));
        assertEquals("下载地址不对", AppUpdater.problemOf(release(2, "https:///a.apk", SHA), 1, DEBUG));
        assertEquals("下载地址不对", AppUpdater.problemOf(release(2, "不是地址", SHA), 1, DEBUG));
    }

    /** 明文 http 只在系统网络策略许这个主机时收：正式版一律不收，测试版只收本机（问策略时传的是主机名） */
    @Test
    public void plainHttpOnlyWhereTheNetworkPolicyAllowsIt() {
        String local = "http://127.0.0.1:8787/update/yongle-erp.apk";
        assertEquals("下载地址是系统不许的明文 http", AppUpdater.problemOf(release(2, local, SHA), 1, RELEASE));
        assertNull(AppUpdater.problemOf(release(2, local, SHA), 1, DEBUG));
        assertNull(AppUpdater.problemOf(release(2, "http://localhost/a.apk", SHA), 1, DEBUG));
        assertEquals("下载地址是系统不许的明文 http", AppUpdater.problemOf(release(2, "http://example.invalid/a.apk", SHA), 1, DEBUG));
        List<String> asked = new ArrayList<>();
        AppUpdater.problemOf(release(2, local, SHA), 1, host -> asked.add(host));
        assertEquals(List.of("127.0.0.1"), asked);
    }

    /** https 不问明文策略 */
    @Test
    public void httpsNeedsNoCleartextPermission() {
        assertNull(AppUpdater.problemOf(release(2, "https://127.0.0.1:8787/a.apk", SHA), 1, RELEASE));
    }

    @Test
    public void hexMatchesTheUsualSha256Text() throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest("abc".getBytes(StandardCharsets.UTF_8));
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", AppUpdater.hex(digest));
    }
}
