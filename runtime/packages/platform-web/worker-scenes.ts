import type { CanvasKit } from 'canvaskit-wasm'
import { applySceneFrame, copyBackdrops, encodeFrame, semanticsMatch, type Presentation, type Replace } from '@nuo/protocol'
import type { PaintedFrame } from './raster.ts'
import type { HostFrame, Widget } from '@nuo/runtime/host'
import { createWorkerRaster, type BitmapFrame } from './worker-raster.ts'
import type { SendMain } from './worker-protocol.ts'

type Active={frame:PaintedFrame;semantics:Presentation['semantics']}
type View={
  node:Widget; dpr:number; raster:ReturnType<typeof createWorkerRaster>
  active?:Active; generation:number; size:number; busy:boolean
}

// A scene has two owners: the worker owns geometry and hit testing; the
// document owns the visible bitmap, accessibility nodes and pointer stamp.
// A successful DOM acknowledgement completes prepare before RSC2 activates.
export function workerScenes(send:SendMain, load:()=>Promise<CanvasKit>) {
  const views=new Map<number,View>()
  const pending=new Map<number,(error?:string)=>void>()
  let serial=0
  let reduced=false
  function transfer(token:number,data:Presentation,image:BitmapFrame) {
    const id=++serial
    return new Promise<void>((resolve,reject)=>{
      const finish=(error?:string)=>{
        clearTimeout(timer)
        pending.delete(id)
        if(error)reject(Error(error))
        else resolve()
      }
      const timeout=15000
      const expires=performance.timeOrigin+performance.now()+timeout
      const timer=setTimeout(()=>finish('Bitmap acknowledgement timed out'),timeout)
      pending.set(id,finish)
      try{send({type:'bitmap',token,id,expires,data,image},[image.bitmap,data.bytes.buffer])}
      catch(e){image.bitmap.close();finish(String(e))}
    })
  }

  async function paint(view:View, data:Presentation, next:Active, base:Replace|null, current:()=>boolean){
    const kit=await load()
    while(current()){
      const size=view.size
      const image=await view.raster.draw(kit,view.node,next.frame,view.dpr,base,reduced)
      if(!current() || view.size!==size) {
        image.bitmap.close()
        continue
      }
      await transfer(view.node.token,data,image)
      return size
    }
    throw Error('Superseded scene')
  }

  function refresh(view:View){
    if(!view.active || view.busy) return
    const {frame,semantics}=view.active
    const generation=++view.generation
    const current=()=>view.generation===generation
    const {session,view:token,revision}=frame
    const data={session,view:token,revision,semantics,backdrops:frame.backdrops,bytes:encodeFrame(frame)}
    view.busy=true
    void paint(view,data,view.active,null,current).then(size=>{
      if(!current())return
      view.busy=false
      if(size!==view.size)refresh(view)
    },e=>{
      if(!current())return
      view.busy=false
      send({type:'sceneError',token,message:String(e)})
    })
  }

  function remove(view:View){
    view.generation++
    view.raster.dispose()
    views.delete(view.node.token)
  }
  return {
    transparency(value:boolean) {
      if(value===reduced)return
      reduced=value
      for(const v of views.values()) if(v.busy || v.active?.frame.backdrops?.length) {
        v.size++
        refresh(v)
      }
    },
    ack(id:number,error?:string){pending.get(id)?.(error)},
    update(frame:HostFrame,dpr:number) {
      const live=new Set<number>()
      for(const node of frame.nodes) {
        if(node.kind!=='scene') continue
        const {token}=node
        live.add(token)
        const v=views.get(token)
        if(!v){
          views.set(token,{node,dpr,raster:createWorkerRaster(),generation:0,size:0,busy:false})
          continue
        }
        const old=v.node
        const resized=dpr!==v.dpr || old.width!==node.width || old.height!==node.height ||
          old.borderWidth!==node.borderWidth || old.showIds!==node.showIds || old.pixelated!==node.pixelated
        v.node=node
        v.dpr=dpr
        if(resized){v.size++;refresh(v)}
      }
      for(const [key,v] of views)if(!live.has(key))remove(v)
    },
    async prepare(token:number,data:Presentation,valid:()=>boolean=()=>true) {
      const v=views.get(token)
      if(!v)throw Error('Missing worker view')
      const generation=++v.generation
      const current=()=>generation===v.generation && valid()
      v.busy=true
      try{
        const base=v.active?.frame??null
        const frame:PaintedFrame=applySceneFrame(base,data.bytes)
        frame.backdrops=copyBackdrops(data.backdrops,frame.rects.length)
        if(!semanticsMatch(frame,data))throw Error('Scene and actions disagree')
        const next={frame,semantics:data.semantics}
        const size=await paint(v,data,next,data.bytes[4]===6?base:null,current)
        return ()=>{
          if(!current())throw Error('Inactive scene')
          v.active=next
          v.busy=false
          if(v.size!==size)refresh(v)
        }
      }catch(e){
        if(current()){
          v.busy=false
          send({type:'sceneError',token,message:String(e)})
        }
        throw e
      }
    },
    dispose(){
      for(const v of views.values())remove(v)
      for(const finish of pending.values())finish('Worker closed')
    }
  }
}
