import type { CanvasKit } from 'canvaskit-wasm'
import type { Widget } from '@nuo/runtime/host'
import { sameStamp, type Replace } from '@nuo/protocol'
import { createRasterBuffer, sceneScale, type PaintedFrame, type RasterResult } from './raster.ts'

export type BitmapFrame = Omit<RasterResult<OffscreenCanvas>, 'canvas'> & { bitmap: ImageBitmap }

// One retained backing store per worker view. A host may reject a candidate
// after it was drawn. Only reuse pixels when they match the supplied base.
export function createWorkerRaster() {
  const raster = createRasterBuffer((w, h) => new OffscreenCanvas(w, h))
  let last: { frame: Replace; pixelated?: boolean; showIds?: boolean; dpr: number; scale: number } | undefined
  let disposed = false
  return {
    async draw(kit: CanvasKit, node: Widget, frame: PaintedFrame, dpr: number, base: PaintedFrame | null,
      reduced=false): Promise<BitmapFrame> {
      if (disposed) throw Error('Inactive worker surface')
      if (!Number.isFinite(dpr) || dpr <= 0) throw Error('Invalid device pixel ratio')
      const scale = sceneScale(node, frame)
      const previous = base && last && sameStamp(base, last.frame) && last.pixelated === node.pixelated &&
        last.showIds === node.showIds && last.dpr === dpr && last.scale === scale ? base : null
      const { canvas, ...stats } = raster.draw(kit, node, frame, scale, previous, dpr, reduced)
      last = { frame, pixelated: node.pixelated, showIds: node.showIds, dpr, scale }
      // transferToImageBitmap() on the retained canvas would clear the base.
      const bitmap = await createImageBitmap(canvas)
      if (disposed) {
        bitmap.close()
        throw Error('Inactive worker surface')
      }
      return { bitmap, ...stats }
    },
    dispose() {
      disposed = true
      last = undefined
      raster.dispose()
    }
  }
}
