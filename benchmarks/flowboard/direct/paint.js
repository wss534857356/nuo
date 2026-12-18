// One CanvasKit renderer for all four routes. It only implements the widget
// subset used in Flowboard. All coordinates come from the PUI1 layout result.
export const family='"Microsoft YaHei UI","Microsoft YaHei",sans-serif'
export const font=w=>(w.weight||400)+' '+(w.fontSize||16)+'px '+family
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))

// Fallback for the original non-editable comparison. The editable CPUI
// page supplies Rust glyphs via the painter's text argument instead.
export function labelPixels(w){
  const tmp=new OffscreenCanvas(1,1)
  const ctx=tmp.getContext('2d',{willReadFrequently:true})
  ctx.font=font(w)
  tmp.width=Math.ceil(ctx.measureText(w.text).width)+4
  tmp.height=Math.ceil((w.fontSize||16)*1.6)+4
  ctx.font=font(w)
  ctx.fillStyle=w.color||'#163c35'
  ctx.textBaseline='middle'
  ctx.fillText(w.text,2,tmp.height/2)
  return ctx.getImageData(0,0,tmp.width,tmp.height)
}

export function visibleNodes(frame,width,height){
  return frame.nodes.filter(w=>(w.shadow||w.background||w.borderColor||w.text||w.kind==='path'||w.kind==='image') &&
    w.x+w.width>=0 && w.x<width && w.y+w.height>=0 && w.y<height)
}

export async function painter(target,{kit,logo,width,height,software,incremental,partialUpload=false,text}){
  const url=URL.createObjectURL(new Blob([typeof kit==='string'?bytes(kit):kit],{type:'application/wasm'}))
  let ck
  try{ck=await CanvasKitInit({locateFile:()=>url})}
  finally{URL.revokeObjectURL(url)}
  const gl=!software && target.getContext('webgl2',{stencil:true,antialias:false})
  const surface=gl?ck.MakeWebGLCanvasSurface(target,null,{majorVersion:2}):ck.MakeSWCanvasSurface(target)
  if(!surface)throw Error('CanvasKit surface unavailable')
  const backend=gl?'WebGL2':'CPU'
  const canvas=surface.getCanvas(), pen=new ck.Paint()
  const mark=ck.MakeImageFromEncoded(bytes(logo))
  const labels=new Map(), paths=new Map(),colors=new Map()
  const scale=Math.min(target.width/width,target.height/height)
  const ox=(target.width-width*scale)/2,oy=(target.height-height*scale)/2
  const rect=ck.XYWHRect
  pen.setAntiAlias(true)
  pen.setStrokeCap(ck.StrokeCap.Round)
  pen.setStrokeJoin(ck.StrokeJoin.Round)
  function style(color,stroke=0,opacity=1){
    if(!colors.has(color))colors.set(color,ck.parseColorString(color))
    const c=colors.get(color)
    pen.setColor(c)
    pen.setAlphaf(c[3]*opacity)
    pen.setStyle(stroke?ck.PaintStyle.Stroke:ck.PaintStyle.Fill)
    if(stroke)pen.setStrokeWidth(stroke)
  }
  function box(w,x,y,color,stroke=0){
    style(color,stroke,w.opacity)
    const r=rect(x+stroke/2,y+stroke/2,w.width-stroke,w.height-stroke)
    const radius=Math.max(0,(w.radius||0)-stroke/2)
    if(radius)canvas.drawRRect(ck.RRectXY(r,radius,radius),pen)
    else canvas.drawRect(r,pen)
  }
  function geometry(d){
    // Never accumulate an unbounded cache of connector positions.
    let p=paths.get(d)
    if(!p){
      p=ck.Path.MakeFromSVGString(d)
      if(!p)throw Error('Invalid path '+d)
      paths.set(d,p)
      if(paths.size>64){
        const oldest=paths.keys().next().value
        paths.get(oldest).delete()
        paths.delete(oldest)
      }
    }
    return p
  }
  function path(d,x,y,color,line,fill,zoom=1){
    const p=geometry(d)
    canvas.save()
    canvas.translate(x,y)
    if(zoom!==1)canvas.scale(zoom,zoom)
    if(fill){style(fill);canvas.drawPath(p,pen)}
    style(color,line)
    canvas.drawPath(p,pen)
    canvas.restore()
  }
  // Use the same system fonts on the two threads. Upload each unique glyph
  // run once. No text, pixels or positions are requested from the document.
  function label(w,x,y){
    const key=[font(w),w.width,w.color,w.text].join('|')
    let img=labels.get(key)
    if(!img){
      const pixels=text?text.pixels(w):labelPixels(w)
      if(labels.size>=256){
        const oldest=labels.keys().next().value
        labels.get(oldest).delete()
        labels.delete(oldest)
      }
      img=ck.MakeImage({width:pixels.width,height:pixels.height,colorType:ck.ColorType.RGBA_8888,
        alphaType:ck.AlphaType.Unpremul,colorSpace:ck.ColorSpace.SRGB},
        pixels.data,pixels.width*4)
      labels.set(key,img)
    }
    const icon=w.icon?(w.iconSize||18)+6:0
    const centered=w.kind==='button'||w.textAlign==='center'
    const left=centered?x+(w.width-img.width()+icon)/2:x-2
    if(w.icon)path(w.icon,left-icon,y+(w.height-icon+6)/2,w.color||'#163c35',2,null,(icon-6)/24)
    style('#FFFFFF',0,w.opacity)
    canvas.drawImage(img,Math.round(left),Math.round(y+(w.height-img.height())/2),pen)
  }
  // PUI1 gives each connector the size of the entire board. Bound the
  // actual curve, including its control points, arrow and round stroke.
  function bounds(w,d=w.d,dx=0,dy=0){
    const x=w.x+dx,y=w.y+dy
    let l=x,t=y,r=x+w.width,b=y+w.height
    if(w.kind==='path'){
      const [x0,y0,x1,y1]=geometry(d).getBounds()
      l=x+x0;t=y+y0;r=x+x1;b=y+y1
    }
    // The fixture's text images have two extra pixels on each side and
    // a taller line box than the layout text. Allow for pixel snapping.
    const pad=w.text?Math.ceil((w.fontSize||16)*.2)+4:(w.strokeWidth||0)/2
    const shadow=w.shadowY||0
    return [Math.floor(ox+(l-pad)*scale)-2,Math.floor(oy+(t-pad+Math.min(0,shadow))*scale)-2,
      Math.ceil(ox+(r+pad)*scale)+2,Math.ceil(oy+(b+pad+Math.max(0,shadow))*scale)+2]
  }
  const intersects=(a,b)=>a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1]
  const screen=[0,0,target.width,target.height]
  // Only a persistent CPU target can retain pixels between flushes. This
  // opt-in is never used with transferToImageBitmap or a GL framebuffer.
  const retain=partialUpload&&!gl
  let visible=[],base,extents,previous
  // PDG1 patches are relative to the down commit, even after coalescing.
  // Restore that immutable snapshot on every move. Neither WebGL's default
  // framebuffer nor transferToImageBitmap preserves the previous output.
  function damage(patch,moved,lines){
    const area=[screen[2],screen[3],0,0]
    function include([l,t,r,b]){
      area[0]=Math.min(area[0],l);area[1]=Math.min(area[1],t)
      area[2]=Math.max(area[2],r);area[3]=Math.max(area[3],b)
    }
    for(const token of [...moved,...lines.keys()]){
      const entry=extents.get(token)
      if(!entry)continue // Drag handles and unpainted containers.
      const shift=moved.has(token)
      include(entry.box)
      include(bounds(entry.w,lines.get(token),shift?patch.dx:0,shift?patch.dy:0))
    }
    if(area[0]>=area[2]||area[1]>=area[3]||!intersects(screen,area))return null
    return [Math.max(0,area[0]),Math.max(0,area[1]),Math.min(screen[2],area[2]),Math.min(screen[3],area[3])]
  }
  function invalidate(){
    base?.delete()
    base=extents=previous=null
  }
  return {
    backend,
    draw(frame,patch,capture){
      if(frame){
        invalidate()
        visible=visibleNodes(frame,width,height)
      }
      const moved=new Set(patch?.tokens)
      const lines=new Map(patch?.paths.map(p=>[p.token,p.d]))
      let dirty=patch&&extents?damage(patch,moved,lines):null
      if(retain){
        const current=dirty
        // Redraw the last position as well. Each delta is relative to down.
        if(dirty&&previous)dirty=[Math.min(dirty[0],previous[0]),Math.min(dirty[1],previous[1]),
          Math.max(dirty[2],previous[2]),Math.max(dirty[3],previous[3])]
        previous=current
      }
      let painted=0
      canvas.save()
      if(dirty&&gl){
        canvas.drawImage(base,0,0)
        canvas.clipRect(dirty,ck.ClipOp.Intersect,false)
      }
      canvas.clear(ck.parseColorString('#e3ebe7'))
      canvas.translate(ox,oy)
      canvas.scale(scale,scale)
      canvas.clipRect(rect(0,0,width,height),ck.ClipOp.Intersect,false)
      for(const w of visible){
        const shift=moved.has(w.token)
        if(dirty&&!shift&&!lines.has(w.token)&&!intersects(dirty,extents.get(w.token).box))continue
        painted++
        const x=w.x+(shift?patch.dx:0), y=w.y+(shift?patch.dy:0)
        if(w.shadow)box(w,x,y+(w.shadowY||0),w.shadow)
        if(w.background)box(w,x,y,w.background)
        if(w.borderColor&&w.borderWidth)box(w,x,y,w.borderColor,w.borderWidth)
        if(w.kind==='path')path(lines.get(w.token)||w.d,x,y,w.color||'#163c35',w.strokeWidth||1,w.fill)
        if(w.text)label(w,x,y)
        if(w.kind==='image'){
          style('#FFFFFF')
          canvas.drawImageRect(mark,rect(0,0,mark.width(),mark.height()),rect(x,y,w.width,w.height),pen)
        }
      }
      canvas.restore()
      if(dirty&&!gl&&!retain){
        // Clipping a CPU path before rasterization changes its edge coverage.
        // Paint intersecting widgets with their original clip, then copy
        // back the untouched exterior with a hard, integer-aligned mask.
        canvas.save()
        canvas.clipRect(dirty,ck.ClipOp.Difference,false)
        canvas.drawImage(base,0,0)
        canvas.restore()
      }
      if(incremental&&capture&&frame){
        if(!retain)base=surface.makeImageSnapshot()
        if(retain||base)extents=new Map(visible.map(w=>[w.token,{w,box:bounds(w)}]))
      }
      // Keep Skia's original unclipped edge coverage, but on a persistent
      // 2D output copy only the part recomposed above into the browser.
      if(retain&&dirty)surface.flush(dirty)
      else surface.flush()
      return {dirty,painted,total:visible.length}
    },
    dispose(){
      invalidate()
      for(const p of [...paths.values(),...labels.values(),mark,pen])p.delete()
      surface.dispose()
      if(gl)gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
