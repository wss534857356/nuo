import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.RenderEffect;
import android.graphics.Shader;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.view.View;

final class FrostedPlate {
    // A light-theme backing view, attached to its window. Call again on preference changes.
    static void apply(View plate, boolean reduceTransparency) {
        float d = plate.getResources().getDisplayMetrics().density;
        boolean available = Build.VERSION.SDK_INT >= 36 &&
            Build.VERSION.SDK_INT_FULL >= Build.VERSION_CODES_FULL.CINNAMON_BUN_2;
        boolean live = available && plate.isHardwareAccelerated() && !reduceTransparency;
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(20f * d);
        bg.setColor(live ? 0x9EFFFFFF : 0xFFF4F8F6);
        plate.setBackground(bg);
        plate.setClipToOutline(true);
        if (available) Api372.update(plate, live, 12f * d);
    }

    static final class Api372 {
        static void update(View plate, boolean live, float sigmaPx) {
            if (!live || sigmaPx <= 0.5f) {
                plate.setBackdropRenderEffect(null);
                return;
            }
            float r = (sigmaPx - 0.5f) / 0.57735f;
            RenderEffect blur = RenderEffect.createBlurEffect(r, r, Shader.TileMode.MIRROR);
            ColorMatrix color = new ColorMatrix();
            color.setSaturation(1.2f);
            plate.setBackdropRenderEffect(RenderEffect.createColorFilterEffect(
                new ColorMatrixColorFilter(color), blur));
        }
    }
}
