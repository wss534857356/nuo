import type { CanvasKit, Surface } from 'canvaskit-wasm'
import type { Replace, WireRect } from '@nuo/protocol'
import type { Widget } from '@nuo/runtime/host'
import type { SceneBackdrop } from '@nuo/protocol'
import { paintBackdrop } from './backdrop.ts'

export type PaintedFrame = Replace & {backdrops?:readonly SceneBackdrop[]}

type Pixels = HTMLCanvasElement | OffscreenCanvas
export type RasterResult<T extends Pixels> = {
  canvas: T
  mode: 'full' | 'dirty' | 'reuse'
  painted: number
  dirtyPixels: number
}

export function sceneScale(node: Widget, frame: Replace) {
  const borders = 2 * (node.borderWidth ?? 0)
  const [, , w, h] = frame.viewBox
  return Math.max(0, Math.min((node.width - borders) / w, (node.height - borders) / h))
}

// Integer device-pixel bounds, excluding the right and bottom edges.
type Bounds = [number, number, number, number]
const halo = 2
const area = ([l,t,r,b]: Bounds) => (r-l) * (b-t)
const join = (a: Bounds,b: Bounds): Bounds => [
  Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])
]

// The codec preserves identity and relative order for untouched records.
// Symmetric difference covers both previous and new bounds without turning
// every index shifted by an insertion/deletion into an invalidation.
function damage(before: Replace, next: Replace, width: number, height: number): Bounds[] | null {
  const old = before.rects, rows = next.rects
  if (old === rows) return []
  const changed = new Set<WireRect>()
  function toggle(r: WireRect | undefined) { if (r && !changed.delete(r)) changed.add(r) }
  for (let i = 0; i < Math.max(old.length,rows.length); i++) {
    if (rows[i] === old[i]) continue
    toggle(rows[i])
    toggle(old[i])
  }
  const [x,y,w,h] = next.viewBox
  const sx = width / w, sy = height / h
  const clips: Bounds[] = []
  for (const r of changed) {
    if (r.fill.endsWith('00')) continue
    // One-pixel fringe for subpixel antialiasing and rounded cell edges.
    let box: Bounds = [
      Math.max(0,Math.floor((r.x-x)*sx)-1), Math.max(0,Math.floor((r.y-y)*sy)-1),
      Math.min(width,Math.ceil((r.x+r.width-x)*sx)+1), Math.min(height,Math.ceil((r.y+r.height-y)*sy)+1)
    ]
    if (box[2] <= box[0] || box[3] <= box[1]) continue
    for (let i=0; i<clips.length;) {
      const b=clips[i]
      if (box[0]>b[2]+halo || box[1]>b[3]+halo || box[2]+halo<b[0] || box[3]+halo<b[1]) { i++; continue }
      box=join(box,b)
      clips.splice(i,1)
      i=0
    }
    clips.push(box)
    // Bound both the number of scene scans and the work spent merging clips.
    if (clips.length > 8 || area(box) > width * height * .6) return null
  }
  return clips
}

function create<T extends Pixels>(kit: CanvasKit, canvas: T) {
  // Keep CPU pixel transfers on a single backing implementation even after
  // repeated readback. Otherwise the browser can change alpha rounding.
  if (!canvas.getContext('2d',{willReadFrequently:true})) throw Error('无法获取绘图上下文')
  const surface = kit.MakeSWCanvasSurface(canvas)
  if (!surface) throw Error('无法创建绘图表面')
  return { canvas, surface }
}

function replay(kit: CanvasKit, surface: Surface, node: Widget, frame: PaintedFrame,
  scale: number, width: number, height: number, clips: Bounds[], reduced:boolean) {
  const [x,y,w,h] = frame.viewBox
  const sx = width/w, sy = height/h
  const edge = node.pixelated ? Math.round : (v: number) => v
  const outline = node.showIds && !node.pixelated
  const ctx = surface.getCanvas()
  const paint = new kit.Paint()
  let painted = 0
  try {
    paint.setAntiAlias(!node.pixelated)
    for (const clip of clips) {
      ctx.save()
      // Keep the antialiaser away from the copy boundary. Adjacent clips
      // are merged above so a scratch halo cannot overwrite another tile.
      ctx.clipRect([clip[0]-halo,clip[1]-halo,clip[2]+halo,clip[3]+halo],kit.ClipOp.Intersect,false)
      ctx.clear(kit.TRANSPARENT)
      // Recompose *every* intersecting layer, bottom to top. Painting just
      // the modified rectangle would leave holes and double-blend alpha.
      const effects=frame.backdrops
      let effect=0
      for (let i=0; i<=frame.rects.length; i++) {
        while (effects?.[effect]?.at===i)
          paintBackdrop(kit,ctx,paint,effects[effect++],x,y,sx,sy,reduced)
        if (i===frame.rects.length) break
        const r=frame.rects[i]
        if (r.fill.endsWith('00') && !outline) continue
        const left=edge((r.x-x)*sx), top=edge((r.y-y)*sy)
        const right=edge((r.x+r.width-x)*sx), bottom=edge((r.y+r.height-y)*sy)
        if (!outline && (right<=clip[0] || bottom<=clip[1] || left>=clip[2] || top>=clip[3])) continue
        const rect=kit.XYWHRect(left,top,right-left,bottom-top)
        paint.setStyle(kit.PaintStyle.Fill)
        paint.setColor(kit.parseColorString(r.fill))
        ctx.drawRect(rect,paint)
        painted++
        if (outline) {
          paint.setStyle(kit.PaintStyle.Stroke)
          paint.setStrokeWidth(Math.max(1, 1.25*sx/(scale || 1)))
          paint.setColor(kit.Color(28,49,49,.55))
          ctx.drawRect(rect,paint)
        }
      }
      ctx.restore()
    }
  } finally { paint.delete() }
  // CanvasKit 0.42 SW supports a dirty IRect. Builds ignoring the optional
  // argument still work because the final composite is independently clipped.
  const sw = surface as Surface & { flush(region: Bounds): void }
  for (const clip of clips) sw.flush(clip)
  return painted
}

function composite(front: Pixels, scratch: Pixels, clips: Bounds[]) {
  const ctx = front.getContext('2d')!
  ctx.save()
  try {
    ctx.beginPath()
    for (const [l,t,r,b] of clips) ctx.rect(l,t,r-l,b-t)
    ctx.clip()
    ctx.globalCompositeOperation='copy' // erase previous pixels even where the new layer is transparent
    ctx.drawImage(scratch,0,0)
  } finally { ctx.restore() }
}

export function createRaster() {
  return createRasterBuffer((width, height) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.setAttribute('aria-hidden', 'true')
    return canvas
  })
}

// Both execution paths share exactly the same pixel geometry, clip policy
// and CanvasKit replay. Only the allocation of the backing canvas differs.
export function createRasterBuffer<T extends Pixels>(allocate: (width: number, height: number) => T) {
  let front: T | undefined
  let scratch: ReturnType<typeof create<T>> | undefined
  function dispose() {
    scratch?.surface.dispose()
    scratch=undefined
    front=undefined
  }
  return {
    dispose,
    draw(kit: CanvasKit,node: Widget,frame: PaintedFrame,scale: number,before: PaintedFrame | null,
      dpr=devicePixelRatio,reduced=false): RasterResult<T> {
      const [,,w,h]=frame.viewBox
      const ratio=Math.min(node.pixelated ? 1 : scale * Math.min(3,dpr || 1),4096/Math.max(w,h))
      const width=Math.max(1,Math.round(w*ratio)),height=Math.max(1,Math.round(h*ratio))
      // A filter reads outside the geometry damage. Rebuild the affected
      // surface on insertion, removal or changes rather than keeping stale pixels.
      const partial=before && !before.backdrops?.length && !frame.backdrops?.length &&
        front && !node.showIds && front.width===width && front.height===height
        ? damage(before,frame,width,height) : null
      if (partial?.length===0 && front) return {canvas:front, mode:'reuse', painted:0, dirtyPixels:0}
      const target = partial ? scratch ??= create(kit,allocate(width,height)) : create(kit,allocate(width,height))
      const clips:Bounds[] = partial ?? [[0,0,width,height]]
      try {
        const painted=replay(kit,target.surface,node,frame,scale,width,height,clips,reduced)
        if (partial && front) composite(front,target.canvas,clips)
        else {
          dispose()
          front=target.canvas
        }
        return {
          canvas:front, mode:partial?'dirty':'full', painted,
          dirtyPixels:clips.reduce((sum,c)=>sum+area(c),0)
        }
      } catch (error) {
        if (target===scratch) scratch=undefined
        throw error
      } finally { if (target!==scratch) target.surface.dispose() }
    }
  }
}
