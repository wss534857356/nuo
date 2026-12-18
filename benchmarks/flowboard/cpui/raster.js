import {font,labelPixels,visibleNodes} from '../direct/paint.js'

async function logoPixels(logo){
  const bytes=Uint8Array.from(atob(logo),c=>c.charCodeAt(0))
  const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
  const {width,height}=image
  const ctx=new OffscreenCanvas(width,height).getContext('2d')
  ctx.drawImage(image,0,0)
  image.close()
  return ctx.getImageData(0,0,width,height)
}

// Hand over committed geometry once and keep the original PDG1 deltas small.
// Both Rust backends receive identical images and share scene preparation.
const instances=new Map()
export async function rustPainter(target,{width,height,incremental,kit,logo,gpu,portable,onLost}){
  if(portable&&!navigator.gpu)throw Error('此浏览器未提供 WebGPU，请改用 WebGL2 或 CPU')
  const bindings=portable?wgpu_bindings:gpu?rustgpu_bindings:cpui_bindings
  if(!instances.has(bindings))instances.set(bindings,bindings({module_or_path:kit}).catch(e=>{
    instances.delete(bindings)
    throw e
  }))
  const wasm=await instances.get(bindings)
  const mark=await logoPixels(logo)
  const ctx=portable?null:gpu?target.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false}):
    target.getContext('2d',{alpha:false})
  if(!portable&&!ctx)throw Error(gpu?'WebGL2 不可用，可切换 CPU 模式':'2D canvas unavailable')
  const surface=portable?await bindings.Raster.forCanvas(target,width,height,incremental):
    new bindings.Raster(target.width,target.height,width,height,incremental,ctx)
  const backend=portable?surface.backend():gpu?'Rust WebGL2':'CPUI'
  if(portable&&backend!=='BrowserWebGpu'){
    surface.free()
    throw Error('Unexpected wgpu backend '+backend)
  }
  if(gpu)target.addEventListener('webglcontextlost',onLost)
  const assets=new Map()
  function bind(w){
    if(!w.text&&w.kind!=='image')return w
    const key=w.text?[font(w),w.color,w.text].join('|'):'logo'
    let asset=assets.get(key)
    if(!asset){
      asset=assets.size+1
      const pixels=w.text?labelPixels(w):mark
      surface.asset(asset,pixels.width,pixels.height,new Uint8Array(pixels.data.buffer))
      assets.set(key,asset)
    }
    return {...w,asset}
  }
  return {
    backend,
    draw(frame,patch){
      const data=frame?JSON.stringify({nodes:visibleNodes(frame,width,height).map(bind)}):''
      const stats=JSON.parse(surface.draw(data,patch?JSON.stringify(patch):''))
      if(gpu||portable)return stats
      // A growth of Wasm linear memory invalidates old typed array views.
      const ptr=surface.ptr()
      const rgba=new Uint8ClampedArray(wasm.memory.buffer,ptr,4*target.width*target.height)
      const image=new ImageData(rgba,target.width,target.height)
      const [x0,y0,x1,y1]=stats.dirty??[0,0,target.width,target.height]
      ctx.putImageData(image,0,0,x0,y0,x1-x0,y1-y0)
      return stats
    },
    dispose(){
      if(gpu)target.removeEventListener('webglcontextlost',onLost)
      surface.free()
      if(gpu&&!ctx.isContextLost())ctx.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
