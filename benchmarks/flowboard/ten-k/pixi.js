import {VERSION,WebGLRenderer,WebGPURenderer,Container,Sprite,Texture,Rectangle,BufferImageSource,Graphics,RenderTexture} from 'pixi.js'
import 'pixi.js/graphics'
import {W,H} from './model.js'

export {VERSION}

// One atlas, with the same premultiplied samples and padding as Nuo.
function textures(images){
  const width=2048,height=1024
  const data=new Uint8Array(width*height*4)
  const source=new BufferImageSource({resource:data,width,height,format:'rgba8unorm',
    alphaMode:'premultiplied-alpha',scaleMode:'linear',autoGenerateMipmaps:false})
  let x=0,y=0,row=0
  const items=[null]
  return {
    items,
    sync(){
      if(items.length>=images.length)return
      const first=y*width
      while(items.length<images.length){
        const img=images[items.length],w=img.width,h=img.height
        if(x+w>width){x=0;y+=row;row=0}
        if(y+h>height)throw Error('纹理图集容量不足')
        for(let j=0;j<h;j++){
          let at=4*((j+y)*width+x)
          for(let i=j*w*4;i<(j+1)*w*4;i+=4){
            const a=img.data[i+3]
            for(let c=0;c<3;c++)data[at++]=Math.round(img.data[i+c]*a/255)
            data[at++]=a
          }
        }
        items.push(new Texture({source,frame:new Rectangle(x,y,w,h)}))
        x+=w;row=Math.max(row,h)
      }
      source.update(first,(y+row)*width)
    },
    dispose(){
      for(const t of items)if(t)t.destroy(false)
      source.unload()
      source.resource=null
    }
  }
}

export async function create(canvas,mode,skins){
  const gpu=mode==='pixigpu'
  if(gpu&&!navigator.gpu)throw Error('WebGPU 不可用')
  const renderer=gpu?new WebGPURenderer():new WebGLRenderer()
  await renderer.init({canvas:canvas.transferControlToOffscreen(),width:W,height:H,resolution:1,
    autoDensity:false,backgroundColor:0xf3f6f5,backgroundAlpha:1,preferWebGLVersion:2,
    skipExtensionImports:true,antialias:true})
  if(gpu?!renderer.gpu?.device:renderer.context.webGLVersion!==2){
    renderer.destroy()
    throw Error('PixiJS 图形接口不匹配')
  }
  const atlas=textures(skins.images)
  const stage=new Container(),wires=new Graphics(),world=new Container({isRenderGroup:true})
  const cache=RenderTexture.create({width:W,height:H,resolution:1,antialias:true})
  const frozen=new Sprite(cache)
  const raised=new Container()
  stage.addChild(wires,frozen,world,raised)
  frozen.visible=false
  const pool=[],entries=new Map()
  let order=[],active=null,original=null

  function update(entry,c){
    if(entry.card===c)return
    const p=skins.parts(c)
    if(atlas.items.length<skins.images.length)atlas.sync()
    while(entry.children.length>p.length)entry.removeChildAt(entry.children.length-1).destroy()
    for(let i=0;i<p.length;i++){
      const part=p[i],texture=atlas.items[part.asset]
      const sprite=entry.children[i]??entry.addChild(new Sprite(texture))
      sprite.texture=texture
      sprite.position.set(part.x,part.y)
    }
    entry.card=c
    entry.position.set(c.x,c.y)
  }
  function reconcile(list){
    const ids=list.map(c=>c.id)
    let same=ids.length===order.length&&ids.every((id,i)=>id===order[i])
    if(!same&&ids.length===order.length&&ids.length){
      // Release or undo moves one card between the array and its last slot.
      const last=ids.at(-1),old=order.at(-1)
      if(entries.has(last))world.setChildIndex(entries.get(last),ids.length-1)
      same=ids.every((id,i)=>world.children[i]===entries.get(id))
      if(!same&&ids.includes(old)){
        world.setChildIndex(entries.get(old),ids.indexOf(old))
        same=ids.every((id,i)=>world.children[i]===entries.get(id))
      }
    }
    if(!same){
      world.removeChildren()
      const keep=new Set(ids)
      for(const [id,entry] of entries){
        if(!keep.has(id)){pool.push(entry);entries.delete(id)}
      }
    }
    for(const c of list){
      let entry=entries.get(c.id)
      if(!entry){
        entry=pool.pop()??new Container()
        entries.set(c.id,entry)
      }
      update(entry,c)
      if(!same)world.addChild(entry)
    }
    order=ids
  }
  function transform(layer,v){
    layer.position.set(v.x,v.y)
    layer.scale.set(v.scale)
  }
  return {
    backend:gpu?'PixiJS WebGPU':'PixiJS WebGL2',
    draw({v,list,segments,moving,op}){
      wires.clear()
      for(const [x,y,u,t] of segments)wires.moveTo(x,y).lineTo(u,t)
      if(segments.length)wires.stroke({width:2,color:0x56827a,cap:'round',join:'round'})
      if(moving){
        if(!active){
          // Capture on pointer-down, outside the stream of move events.
          original=entries.get(moving.id)
          original.alpha=0
          transform(world,v)
          stage.removeChild(world)
          renderer.render({container:world,target:cache,clear:true,clearColor:[0,0,0,0]})
          frozen.visible=true
          active=pool.pop()??new Container()
          raised.addChild(active)
          transform(raised,v)
          update(active,moving)
        }
        active.position.set(moving.x,moving.y)
      }else{
        if(active){
          original.alpha=1
          original=null
          raised.removeChild(active);pool.push(active);active=null
          stage.addChildAt(world,2);frozen.visible=false
        }
        // A pure camera change can reuse the existing render group whenever
        // it already contains the entire viewport. Clip the excess on GPU.
        const camera=op==='pan'||op==='zoom'||op==='up'||op==='down'
        if(!camera||!list.every(c=>entries.get(c.id)?.card===c))reconcile(list)
        transform(world,v)
      }
      renderer.render(stage)
      return {painted:op==='drag'?1:order.length,cached:op==='drag'?order.length-1:0}
    },
    dispose(){
      for(const e of pool)e.destroy({children:true})
      if(!world.parent)world.destroy({children:true})
      stage.destroy({children:true})
      renderer.destroy()
      cache.source.unload();cache.destroy(false)
      atlas.dispose()
    }
  }
}
