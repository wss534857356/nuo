// Pixi owns the display list, batching and rendering. The host owns React,
// PUI1 layout, PDG1 pointer routing, text and transient editing for all modes.
import {
  VERSION, WebGLRenderer, WebGPURenderer, Container, Graphics, GraphicsContext,
  GraphicsPath, BufferImageSource, Texture, Rectangle, Sprite, RenderTexture
} from 'pixi.js'
import 'pixi.js/graphics'
import {visibleNodes} from '../direct/paint.js'
import {sceneAssets} from './board-text.js'
import {logoPixels} from './raster.js'

export {VERSION}

function atlasFor(text,mark){
  const width=2048,height=1024
  const bytes=new Uint8Array(width*height*4)
  const source=new BufferImageSource({resource:bytes,width,height,format:'rgba8unorm',
    alphaMode:'premultiplied-alpha',scaleMode:'linear',autoGenerateMipmaps:false})
  const textures=new Map()
  let x=1,y=1,row=0,first=Infinity,end=0
  function clear(){
    for(const t of textures.values())t.destroy(false)
    textures.clear()
    x=y=1;row=0
    bytes.fill(0)
    first=0;end=width*height
  }
  function upload(id,pixels){
    const {data,width:w,height:h}=pixels
    if(x+w+1>width){x=1;y+=row+2;row=0}
    if(y+h+1>height||w+2>width)throw Error('Pixi label atlas full')
    first=Math.min(first,y*width+x)
    for(let j=0;j<h;j++){
      let at=4*((j+y)*width+x)
      for(let i=j*w*4;i<(j+1)*w*4;i+=4){
        const a=data[i+3]
        for(let c=0;c<3;c++)bytes[at++]=Math.round(data[i+c]*a/255)
        bytes[at++]=a
      }
    }
    end=Math.max(end,(y+h-1)*width+x+w)
    textures.set(id,new Texture({source,frame:new Rectangle(x,y,w,h)}))
    row=Math.max(row,h)
    x+=w+2
  }
  const assets=sceneAssets(text,mark,upload,clear)
  return {
    map(nodes){
      const list=assets.map(nodes)
      if(end>first)source.update(first,end)
      first=Infinity;end=0
      return list
    },
    texture:id=>textures.get(id),
    dispose(){
      clear()
      // Pixi's WebGPU batch cache references source/sampler pairs beyond
      // renderer teardown. Unload the device storage and drop the CPU bytes.
      source.unload()
      source.resource=null
    }
  }
}

function stroke(graphics,d,color,width,fill){
  const path=new GraphicsPath(d)
  if(fill)graphics.path(path).fill(fill)
  graphics.path(path).stroke({color,width,join:'round',cap:'round'})
}

function shape(w){
  const g=new GraphicsContext()
  // With automatic batching, the tessellated rounded frames exceed Pixi's
  // geometry threshold and split nearly every card into several draws.
  g.batchMode='batch'
  const rect=(offset=0)=>g.roundRect(0,offset,w.width,w.height,w.radius||0)
  if(w.shadow)rect(w.shadowY||0).fill(w.shadow)
  if(w.background)rect().fill(w.background)
  if(w.borderWidth&&w.borderColor)rect().stroke({width:w.borderWidth,color:w.borderColor,alignment:1,join:'round'})
  if(w.d)stroke(g,w.d,w.color||'#163c35',w.strokeWidth||1,w.fill)
  return g
}

function position(entry,dx=0,dy=0){
  const {node:w,root,label,icon}=entry
  const x=w.x+dx,y=w.y+dy
  root.position.set(x,y)
  if(label){
    const iconWidth=w.icon?(w.iconSize||18)+6:0
    const centered=w.kind==='button'||w.textAlign==='center'
    const left=centered?(w.width-label.width+iconWidth)/2:-2
    label.position.set(Math.round(x+left)-x,Math.round(y+(w.height-label.height)/2)-y)
    if(icon)icon.position.set(left-iconWidth,(w.height-iconWidth+6)/2)
  }
}

export async function painter(target,{width,height,logo,text,pixiGPU}){
  const mark=await logoPixels(logo)
  if(pixiGPU&&!navigator.gpu)throw Error('WebGPU 不可用，请选择 WebGL2')
  const renderer=pixiGPU?new WebGPURenderer():new WebGLRenderer()
  // Instantiate the requested API directly. Never accept a silent fallback.
  await renderer.init({canvas:target,width:target.width,height:target.height,
    preferWebGLVersion:2,resolution:1,antialias:true,backgroundColor:0xe3ebe7,
    backgroundAlpha:1,autoDensity:false,skipExtensionImports:true})
  if(pixiGPU?!renderer.gpu?.device:renderer.context.webGLVersion!==2){
    renderer.destroy()
    throw Error('Unexpected PixiJS device')
  }
  const atlas=atlasFor(text,mark)
  const scale=Math.min(target.width/width,target.height/height)
  const ox=(target.width-width*scale)/2,oy=(target.height-height*scale)/2
  const stage=new Container(),scene=new Container(),links=new Container({isRenderGroup:true})
  scene.position.set(ox,oy)
  scene.scale.set(scale)
  stage.addChild(scene)
  const fixed=new Container()
  fixed.position.set(ox,oy)
  fixed.scale.set(scale)
  const cache=RenderTexture.create({width:target.width,height:target.height,resolution:1,antialias:true})
  const cardLayer=new Sprite(cache)
  cardLayer.scale.set(1/scale)
  cardLayer.position.set(-ox/scale,-oy/scale)
  // Preserve the board clip in overview, including when dragging to an edge.
  if(oy>0){
    const top=Math.round(oy),bottom=Math.round(oy+height*scale)
    stage.addChild(new Graphics().rect(0,0,target.width,top).rect(0,bottom,target.width,target.height-bottom).fill(0xe3ebe7))
  }
  const entries=new Map(),shared=new Map()
  function graphic(key,make){
    if(!shared.has(key))shared.set(key,make())
    return new Graphics(shared.get(key))
  }
  function create(w,edge){
    const root=new Container()
    const entry={root,node:w}
    if(edge){
      // Isolate mutable curves so their geometry invalidation does not
      // rebuild the batches containing all the static cards.
      entry.line=new Graphics()
      root.addChild(entry.line)
    }else if(w.background||w.d||w.borderWidth||w.shadow){
      const key=JSON.stringify([w.width,w.height,w.radius,w.background,w.borderColor,w.borderWidth,
        w.shadow,w.shadowY,w.d,w.color,w.fill,w.strokeWidth])
      root.addChild(graphic(key,()=>shape(w)))
    }
    if(w.kind==='image'){
      const sprite=entry.image=new Sprite(atlas.texture(w.asset))
      sprite.width=w.width;sprite.height=w.height
      root.addChild(sprite)
    }
    if(w.text){
      if(w.icon){
        entry.icon=graphic(w.icon+':'+w.color,()=>{
          const g=new GraphicsContext()
          stroke(g,w.icon,w.color||'#163c35',2)
          return g
        })
        entry.icon.scale.set((w.iconSize||18)/24)
        root.addChild(entry.icon)
      }
      entry.label=new Sprite(atlas.texture(w.asset))
      root.addChild(entry.label)
    }
    return entry
  }
  function setLine(entry,d){
    if(entry.d===d)return
    const w=entry.node
    stroke(entry.line.clear(),d,w.color||'#163c35',w.strokeWidth||1,w.fill)
    entry.d=d
  }
  function drop(entry){
    entry.line?.destroy()
    entry.root.destroy({children:true})
  }
  function commit(frame,activeId){
    const list=atlas.map(visibleNodes(frame,width,height))
    const live=new Set()
    scene.removeChildren()
    fixed.removeChildren()
    links.removeChildren()
    // The React board raises the captured card above its siblings. Render
    // all earlier card layers into one transparent texture on pointer-down.
    // Keep both the connectors below it and the raised card live.
    const fixedTokens=new Set()
    if(activeId!=null){
      let inside=false,found=false
      for(const w of frame.nodes){
        if(w.testId==='layer-'+activeId){found=true;break}
        if(w.testId?.startsWith('layer-'))inside=true
        if(inside)fixedTokens.add(w.token)
      }
      if(!found)throw Error('Missing active layer '+activeId)
    }
    let linked=false
    for(const node of list){
      const edge=node.kind==='path'&&(node.testId?.startsWith('edge-')||node.testId==='preview')
      if(edge&&!linked){scene.addChild(links);linked=true}
      const parent=edge?links:fixedTokens.has(node.token)?fixed:scene
      if(parent===fixed&&!fixed.children.length)scene.addChild(cardLayer)
      live.add(node.token)
      let e=entries.get(node.token)
      // A full commit can insert a selection ring, reorder existing nodes,
      // resize ports, or reassign textures after an atlas repack.
      const old=e?.node
      if(e&&(old.background!==node.background||old.radius!==node.radius||old.width!==node.width||
        old.height!==node.height||old.borderColor!==node.borderColor||old.shadow!==node.shadow||
        old.shadowY!==node.shadowY||old.borderWidth!==node.borderWidth||old.color!==node.color||
        old.icon!==node.icon||(!edge&&old.d!==node.d))){
        drop(e)
        e=null
      }
      if(!e){
        e=create(node,edge)
        entries.set(node.token,e)
      }
      e.node=node
      if(e.label)e.label.texture=atlas.texture(node.asset)
      if(e.image&&e.image.texture!==atlas.texture(node.asset)){
        e.image.texture=atlas.texture(node.asset)
        e.image.width=node.width
        e.image.height=node.height
      }
      if(e.line)setLine(e,node.d)
      e.root.alpha=node.opacity??1
      position(e)
      parent.addChild(e.root)
    }
    for(const [token,e] of entries)if(!live.has(token)){drop(e);entries.delete(token)}
    if(fixed.children.length)
      renderer.render({container:fixed,target:cache,clear:true,clearColor:[0,0,0,0]})
  }
  return {
    backend:pixiGPU?'PixiJS WebGPU':'PixiJS WebGL2',
    draw(frame,patch,capture,activeId){
      let updated=0
      if(frame){
        commit(frame,capture?activeId:null)
        updated=entries.size
      }else{
        for(const token of patch.tokens){
          const e=entries.get(token)
          if(e){
            if(e.root.parent===fixed)throw Error('Moving a cached card')
            position(e,patch.dx,patch.dy);updated++
          }
        }
        for(const {token,d} of patch.paths){
          const entry=entries.get(token)
          if(!entry?.line)throw Error('Missing connector '+token)
          setLine(entry,d)
          updated++
        }
      }
      renderer.render(stage)
      const cached=fixed.children.length
      return {dirty:null,painted:entries.size-(patch?cached:0),total:entries.size,updated,cached}
    },
    dispose(){
      scene.removeChildren()
      links.removeChildren()
      fixed.removeChildren()
      for(const entry of entries.values())drop(entry)
      for(const context of shared.values())context.destroy()
      fixed.destroy()
      cardLayer.destroy()
      links.destroy()
      stage.destroy({children:true})
      renderer.destroy()
      cache.source.unload()
      cache.destroy(false)
      atlas.dispose()
    }
  }
}
