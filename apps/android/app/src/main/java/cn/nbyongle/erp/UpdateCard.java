package cn.nbyongle.erp;

import android.app.Activity;
import android.app.Dialog;
import android.content.res.Resources;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.TextView;
import java.util.Objects;

/**
 * “发现新版本”卡片（layout/update_card.xml）：居中的整块卡片（平板上最宽 420dp），单独一个对话框窗口，盖在页面和启动画面上面，背后压暗。
 * 商标、标题、新版本号、清单里的更新说明（没有就收起，长了能滚）。“下载并安装”交给 onInstall；“稍后”、返回键、点卡片外面
 * 都交给 onLater。dismiss 只收起、两个都不调（Activity 重建、销毁时用，不算“稍后”）。只由 AppUpdater 调用。
 */
final class UpdateCard {
    /** 背后压暗多少：比系统对话框的默认更暗一点，卡片更显眼 */
    private static final float DIM = 0.6f;

    private final Dialog dialog;

    private UpdateCard(Dialog dialog) {
        this.dialog = dialog;
    }

    static UpdateCard show(Activity activity, String versionName, String notes, Runnable onInstall, Runnable onLater) {
        Dialog dialog = new Dialog(activity);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setContentView(R.layout.update_card);
        Window window = Objects.requireNonNull(dialog.getWindow());
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.setLayout(widthOf(activity), ViewGroup.LayoutParams.WRAP_CONTENT);
        window.setGravity(Gravity.CENTER);
        window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        window.setDimAmount(DIM);
        TextView version = dialog.findViewById(R.id.update_version);
        version.setText(activity.getString(R.string.update_found_message, versionName));
        if (!notes.isEmpty()) {
            TextView text = dialog.findViewById(R.id.update_notes);
            text.setText(notes);
            dialog.findViewById(R.id.update_notes_box).setVisibility(View.VISIBLE);
        }
        dialog.setCanceledOnTouchOutside(true);
        dialog.setOnCancelListener(d -> onLater.run());
        dialog.findViewById(R.id.update_later).setOnClickListener(v -> dialog.cancel());
        dialog.findViewById(R.id.update_install).setOnClickListener(v -> {
            dialog.dismiss();
            onInstall.run();
        });
        dialog.show();
        return new UpdateCard(dialog);
    }

    /**
     * 窗口宽度：卡片最宽 update_card_max_width 加两边留白，但不超过屏幕的最小宽度（竖屏宽）。按最小宽度算是因为转屏不重建页面，
     * 卡片开着时转屏也不会比屏幕宽；手机上就是竖屏铺满、四边留白，横屏时和竖屏一样宽、居中。
     */
    private static int widthOf(Activity activity) {
        Resources res = activity.getResources();
        int widest = res.getDimensionPixelSize(R.dimen.update_card_max_width) + 2 * res.getDimensionPixelSize(R.dimen.update_card_margin);
        int screen = Math.round(res.getConfiguration().smallestScreenWidthDp * res.getDisplayMetrics().density);
        return Math.min(widest, screen);
    }

    /** 收起，不算“稍后” */
    void dismiss() {
        dialog.dismiss();
    }
}
