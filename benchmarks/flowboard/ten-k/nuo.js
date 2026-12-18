import {W,H,CW,CH,toScreen} from './model.js'

const devices=new Map()
export async function createNuo(canvas,mode,kit,skins){
  const portable=mode==='wgpu'
  if(portable&&!navigator.gpu)throw Error('WebGPU 不可用')
  const lib=portable?wgpu_bindings:rustgpu_bindings
  if(!devices.has(mode))devices.set(mode,lib({module_or_path:kit}).catch(e=>{devices.delete(mode);throw e}))
  await devices.get(mode)
  const target=canvas.transferControlToOffscreen()
  const gl=portable?null:target.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false})
  if(!portable&&!gl)throw Error('WebGL2 不可用')
  const surface=portable?await lib.Raster.forCanvas(target,W,H,true):new lib.Raster(W,H,W,H,true,gl)
  const backend=portable?surface.backend():'Rust WebGL2'
  if(portable&&backend!=='BrowserWebGpu')throw Error('Unexpected wgpu adapter')
  const {images,parts}=skins
  let packet=new Float32Array(6*1024)
  let offset=0,next=1,prior
  function put(asset,x,y,w,h){
    if(offset===packet.length){
      const bigger=new Float32Array(packet.length*2)
      bigger.set(packet);packet=bigger
    }
    packet[offset++]=asset
    packet[offset++]=x
    packet[offset++]=y
    packet[offset++]=w
    packet[offset++]=h
    packet[offset++]=1
  }
  function damage(moving,segments,v){
    const [x,y]=toScreen(v,moving)
    let l=x-CW*v.scale/2,t=y-CH*v.scale/2,r=x+CW*v.scale/2,b=y+CH*v.scale/2
    for(const [x0,y0,x1,y1] of segments){
      l=Math.min(l,x0,x1);r=Math.max(r,x0,x1)
      t=Math.min(t,y0,y1);b=Math.max(b,y0,y1)
    }
    const a=[Math.floor(l)-3,Math.floor(t)-3,Math.ceil(r)+3,Math.ceil(b)+3]
    const old=prior??a
    prior=a
    return [Math.max(0,Math.min(a[0],old[0])),Math.max(0,Math.min(a[1],old[1])),
      Math.min(W,Math.max(a[2],old[2])),Math.min(H,Math.max(a[3],old[3]))]
  }
  return {
    backend,
    draw({v,list,segments,moving,op}){
      let region
      if(moving){
        region=damage(moving,segments,v)
        if(op!=='drag'||region[2]<=region[0]||region[3]<=region[1])region=null
      }else prior=null
      const [l,t,r,b]=region??[0,0,W,H]
      offset=0
      put(-1,0,0,W,H)
      for(const line of segments)put(0,...line)
      const s=v.scale,halfW=CW/2*s,halfH=CH/2*s
      let painted=0
      for(const card of list){
        const x=v.x+card.x*s,y=v.y+card.y*s
        if(region&&(x+halfW<l||x-halfW>r||y+halfH<t||y-halfH>b))continue
        painted++
        for(const piece of parts(card)){
          const img=images[piece.asset]
          put(piece.asset,x+piece.x*s,y+piece.y*s,img.width*s,img.height*s)
        }
      }
      while(next<images.length){
        const img=images[next]
        surface.asset(next,img.width,img.height,new Uint8Array(img.data.buffer,img.data.byteOffset,img.data.byteLength))
        next++
      }
      const stats=JSON.parse(surface.drawSprites(packet.subarray(0,offset),...(region??[0,0,0,0])))
      return {painted,primitives:offset/6,stats}
    },
    dispose(){
      surface.free()
      if(gl&&!gl.isContextLost())gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
