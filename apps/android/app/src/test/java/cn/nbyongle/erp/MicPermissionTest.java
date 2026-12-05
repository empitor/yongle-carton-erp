package cn.nbyongle.erp;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 网页要麦克风：只认 ERP 来源、只要录音的请求；系统权限框的结果怎么算给了 */
public class MicPermissionTest {
    private static final String HOME = "https://erp.example.invalid/";
    private static final String AUDIO = "android.webkit.resource.AUDIO_CAPTURE";
    private static final String VIDEO = "android.webkit.resource.VIDEO_CAPTURE";

    @Test
    public void erpPageAskingOnlyForAudioCanBeAsked() {
        assertTrue(MicPermission.askable("https://erp.example.invalid/", HOME, new String[] {AUDIO}));
        assertTrue(MicPermission.askable("https://erp.example.invalid:443", HOME, new String[] {AUDIO}));
    }

    /** 别的来源（主机、协议、端口任一不同，或认不出）一律不给 */
    @Test
    public void otherOriginsAreRefused() {
        assertFalse(MicPermission.askable("https://other.example.invalid/", HOME, new String[] {AUDIO}));
        assertFalse(MicPermission.askable("http://erp.example.invalid/", HOME, new String[] {AUDIO}));
        assertFalse(MicPermission.askable("https://erp.example.invalid:8443/", HOME, new String[] {AUDIO}));
        assertFalse(MicPermission.askable("null", HOME, new String[] {AUDIO}));
    }

    /** 要了录音以外的（摄像头、录音加摄像头、什么都没要）一律不给 */
    @Test
    public void requestsForAnythingButAudioAloneAreRefused() {
        assertFalse(MicPermission.askable(HOME, HOME, new String[] {VIDEO}));
        assertFalse(MicPermission.askable(HOME, HOME, new String[] {AUDIO, VIDEO}));
        assertFalse(MicPermission.askable(HOME, HOME, new String[0]));
    }

    /** 系统权限框被打断时回空数组：算没给 */
    @Test
    public void onlyAGrantedSingleResultCounts() {
        assertTrue(MicPermission.granted(new int[] {0}));
        assertFalse(MicPermission.granted(new int[] {-1}));
        assertFalse(MicPermission.granted(new int[0]));
    }
}
