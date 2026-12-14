import type { Canvas, CanvasKit, ImageFilter, Paint } from 'canvaskit-wasm'
import type { SceneBackdrop } from '@nuo/protocol'

// Runs on CanvasKit itself, including OffscreenCanvas. No DOM, CSS or screen
// capture is involved. The saved layer samples only earlier scene commands.
export function paintBackdrop(kit: CanvasKit, canvas: Canvas, paint: Paint, b: SceneBackdrop,
  ox:number, oy:number, sx:number, sy:number, reduced:boolean) {
  const rect = kit.XYWHRect((b.x-ox)*sx,(b.y-oy)*sy,b.width*sx,b.height*sy)
  const r = Math.min(b.radius,b.width/2,b.height/2)
  let filter:ImageFilter | null = null
  canvas.save()
  try {
    canvas.clipRRect(kit.RRectXY(rect,r*sx,r*sy),kit.ClipOp.Intersect,true)
    let fallback = reduced
    if (!fallback && (b.sigma || b.saturation !== 1)) {
      if (b.sigma) {
        filter = kit.ImageFilter.MakeBlur(b.sigma*sx,b.sigma*sy,kit.TileMode.Mirror,null)
        fallback = !filter
      }
      if (!fallback && b.saturation !== 1) {
        const s=b.saturation, red=.213*(1-s), g=.715*(1-s), blue=.072*(1-s)
        const color = kit.ColorFilter.MakeMatrix([
          red+s,g,blue,0,0, red,g+s,blue,0,0, red,g,blue+s,0,0, 0,0,0,1,0
        ])
        try {
          const composed=kit.ImageFilter.MakeColorFilter(color,filter)
          filter?.delete()
          filter=composed
          fallback = !filter
        } finally { color.delete() }
      }
      if (filter) {
        canvas.saveLayer(undefined,rect,filter,0,kit.TileMode.Mirror)
        canvas.restore()
      }
    }
    paint.setStyle(kit.PaintStyle.Fill)
    paint.setColor(kit.parseColorString(fallback ? b.fallback : b.tint))
    canvas.drawRect(rect,paint)
  } finally {
    filter?.delete()
    canvas.restore()
  }
}
