import android.graphics.Canvas;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Path;
import android.graphics.RecordingCanvas;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.RenderEffect;
import android.graphics.RenderNode;
import android.graphics.Shader;

// API 31+. Keep one instance per plate on the UI thread and recreate on density changes.
// The host owns the source display list. Draw it normally before drawPlate(), then
// draw the sharp toolbar content afterwards. All coordinates are in the same pixel space.
final class BoardLens {
    private final RenderNode copy = new RenderNode("board-sample");
    private final Rect sample = new Rect();
    private final Path mask = new Path();
    private final float radius;
    private final int halo;

    BoardLens(float density) {
        float sigma = 12f * density;
        float r = (sigma - 0.5f) / 0.57735f;
        halo = (int) Math.ceil(3 * sigma);
        radius = 20f * density;
        ColorMatrix color = new ColorMatrix();
        color.setSaturation(1.2f);
        RenderEffect blur = RenderEffect.createBlurEffect(r, r, Shader.TileMode.MIRROR);
        copy.setRenderEffect(RenderEffect.createColorFilterEffect(
            new ColorMatrixColorFilter(color), blur));
    }

    // board is opaque, rooted at (0,0), and excludes the overlay. The optional
    // extra sampling area is an estimate, not a guarantee of identical edge pixels.
    void drawPlate(Canvas out, RenderNode board, RectF plate, boolean reduceTransparency) {
        if (plate.isEmpty()) return;
        mask.rewind();
        mask.addRoundRect(plate, radius, radius, Path.Direction.CW);
        plate.roundOut(sample);
        sample.inset(-halo, -halo);
        boolean live = !reduceTransparency && out.isHardwareAccelerated()
            && board != null && board.hasDisplayList()
            && sample.intersect(0, 0, board.getWidth(), board.getHeight());
        if (live) {
            copy.setPosition(sample);
            RecordingCanvas c = copy.beginRecording();
            try {
                c.translate(-sample.left, -sample.top);
                c.drawRenderNode(board);
            } finally {
                copy.endRecording();
            }
        } else {
            copy.discardDisplayList();
        }
        int state = out.save();
        try {
            out.clipPath(mask);
            if (live) out.drawRenderNode(copy);
            out.drawColor(live ? 0x9EFFFFFF : 0xFFF4F8F6);
        } finally {
            out.restoreToCount(state);
        }
    }

    void dispose() {
        copy.discardDisplayList();
    }
}
