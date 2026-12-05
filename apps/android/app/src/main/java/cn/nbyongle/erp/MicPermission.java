package cn.nbyongle.erp;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.util.Log;
import android.webkit.PermissionRequest;
import java.util.Arrays;

/**
 * 网页要用麦克风录音（WebChromeClient.onPermissionRequest）：只认 ERP 来源、只要录音一样的请求（askable），别的一律拒。
 * 手机已经给了录音权限就直接给网页；没给就弹系统的权限框问用户，答了再给或拒。一次只挂一个等着的请求：新的来了旧的拒掉；
 * 系统权限框已经开着时不再弹第二个，答了给最新的那个。网页撤回（onPermissionRequestCanceled）就不再等它；Activity 销毁、
 * 换新 WebView 前拒掉等着的。只由入口调用。
 */
final class MicPermission {
    /** requestPermissions 用的请求号，入口在 onRequestPermissionsResult 里按它转过来 */
    static final int REQUEST_CODE = 42;
    private static final String[] AUDIO = {PermissionRequest.RESOURCE_AUDIO_CAPTURE};

    private final Activity activity;
    /** ERP 网址：只有和它同来源（协议、主机、端口都相同）的页面能要麦克风 */
    private final String home;
    /** 等用户在系统权限框里答的网页请求（没有 = null）；系统权限框开着 */
    private PermissionRequest pending;
    private boolean asking;

    MicPermission(Activity activity, String home) {
        this.activity = activity;
        this.home = home;
    }

    /** 纯规则：能不能给（或去问用户）——请求的页面是 ERP 来源，要的正好只有录音 */
    static boolean askable(String origin, String home, String[] resources) {
        return WebRules.routeOf(origin, home) == WebRules.Route.INSIDE && Arrays.equals(resources, AUDIO);
    }

    /** 纯规则：系统权限框的结果是不是给了录音（被打断时系统回空数组，算没给） */
    static boolean granted(int[] results) {
        return results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED;
    }

    /** WebChromeClient.onPermissionRequest 转到这里 */
    void onRequest(PermissionRequest request) {
        if (!askable(String.valueOf(request.getOrigin()), home, request.getResources())) {
            Log.w(Shell.TAG, "网页要的权限不给：" + Arrays.toString(request.getResources()));
            request.deny();
            return;
        }
        denyPending();
        if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            request.grant(AUDIO);
            return;
        }
        pending = request;
        if (asking) return;
        asking = true;
        activity.requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, REQUEST_CODE);
    }

    /** 入口的 onRequestPermissionsResult 转过来：给或拒等着的那个请求 */
    void onResult(int[] results) {
        asking = false;
        if (pending == null) return;
        if (granted(results)) pending.grant(AUDIO);
        else pending.deny();
        pending = null;
    }

    /** 网页自己撤回了请求（页面关了、跳走了）：不再等它，也不用答 */
    void canceled(PermissionRequest request) {
        if (request == pending) pending = null;
    }

    /** Activity 销毁、换新 WebView 前，或来了新请求：拒掉等着的那个 */
    void denyPending() {
        if (pending != null) pending.deny();
        pending = null;
    }
}
