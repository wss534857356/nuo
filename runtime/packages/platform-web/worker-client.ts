import type { HostEvent } from '@nuo/runtime/host'
import { createMotion } from '@nuo/runtime/host'
import { createPresenter } from './index.ts'
import type { ToWorker, ToMain, Environment, WorkerScript } from './worker-protocol.ts'

type Presenter=ReturnType<typeof createPresenter>
function environment(ui:Presenter):Environment {
  return {...ui.viewport(),font:ui.fontFamily(),locale:ui.textLocale(),
    density:devicePixelRatio,textEpoch:ui.textEpoch()}
}

export function startWorker(entry:HTMLScriptElement, fallback:(reason:string)=>void, fail:(e:unknown)=>void) {
  let worker:Worker|undefined, ui:Presenter|undefined
  let motion:ReturnType<typeof createMotion>|undefined
  const transparency=matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)')
  const preferences=()=>post({type:'transparency',reduced:transparency.matches})
  let closed=false,ready=false,seq=0,dragInFlight=0
  let pendingMove:Extract<HostEvent,{kind:'drag'}>|undefined
  let startup=0,initial:Environment|undefined
  let bootstrap:string|undefined
  const editing=new Map<number,{seq:number;value:string}>()
  function revoke(){
    if(bootstrap)URL.revokeObjectURL(bootstrap)
    bootstrap=undefined
  }
  function source(name:string):WorkerScript {
    const embedded=document.querySelector('script[data-module="'+name+'"]')
    return embedded?{source:embedded.textContent!}:{url:new URL(name,document.baseURI).href}
  }
  function binary(name:string) {
    const data=document.querySelector('script[data-wasm="'+name+'"]')
    return data?'data:application/wasm;base64,'+data.textContent!.trim():new URL(name,document.baseURI).href
  }
  function post(message:ToWorker) {
    if(!closed)worker?.postMessage(message)
  }
  function close(){
    if(closed)return
    closed=true
    clearTimeout(startup)
    worker?.terminate()
    transparency.removeEventListener('change',preferences)
    motion?.dispose()
    ui?.dispose()
    revoke()
    editing.clear()
  }
  function stop(reason:string){
    if(closed)return
    close()
    // Only retry on the main thread before any application code has run.
    if(!ready)fallback(reason)
    else fail(reason)
  }
  function send(event:HostEvent) {
    if(!ui||closed)return
    if(event.kind==='drag'){
      if(event.phase==='move' && dragInFlight){pendingMove=event;return}
      if(event.phase!=='move') {dragInFlight=0;pendingMove=undefined}
      else dragInFlight=seq+1
    }
    if(event.kind==='input')editing.set(event.token,{seq:seq+1,value:event.value})
    post({type:'event',seq:++seq,event,env:event.kind==='resize'?environment(ui):undefined})
  }

  function receive({data:m}:MessageEvent<ToMain>){
    if(closed){
      if(m.type==='bitmap')m.image.bitmap.close()
      return
    }
    if(m.type==='fatal')return stop(m.message)
    if(m.type==='ready'){ready=true;revoke();return}
    if(m.type==='mount'){
      if(ui)throw Error('Worker already mounted')
      ui=createPresenter(send,m.meta,true)
      motion=createMotion(ui)
      transparency.addEventListener('change',preferences)
      let saved=''
      try{saved=ui.load()}catch(e){ui.report(String(e))}
      initial=environment(ui)
      post({type:'connect',env:initial,saved,reduced:transparency.matches})
      return
    }
    if(!ui)throw Error('Unexpected Worker message before mount')
    switch(m.type){
      case 'frame':{
        // An older echo cannot replace unacknowledged edits or move the caret.
        if(editing.size){
          for(const [token,input] of editing){
            if(m.seq>=input.seq){editing.delete(token);continue}
            const field=m.frame.nodes.find(n=>n.token===token && n.kind==='input')
            if(field)field.text=input.value
            else editing.delete(token)
          }
        }
        motion!.commit(m.frame,m.frame.motion??[])
        clearTimeout(startup)
        if(initial){
          const {width,height}=ui.viewport()
          if(width!==initial.width || height!==initial.height || ui.textEpoch()!==initial.textEpoch)
            send({kind:'resize',width,height})
          initial=undefined
        }
        break
      }
      case 'move':
        if(m.seq===dragInFlight){
          dragInFlight=0
          const next=pendingMove
          pendingMove=undefined
          if(next)send(next)
        }
        break
      case 'patch':ui.patchDrag(m.patch);break
      case 'drawing':
        post({type:'drawing',script:source('canvaskit.js'),binary:binary('canvaskit.wasm')})
        break
      case 'bitmap':
        try{
          if(performance.timeOrigin+performance.now()>=m.expires)throw Error('Expired scene bitmap')
          const scene=ui.scene(m.token)
          if(!scene)throw Error('Scene unmounted')
          scene.presentBitmap(m.data,m.image)
          // FIFO: any subsequent press for these pixels arrives after this ACK.
          post({type:'ack',id:m.id})
        }catch(error){post({type:'ack',id:m.id,error:String(error)})}
        finally{m.image.bitmap.close()}
        break
      case 'sceneError':ui.scene(m.token)?.bitmapError(m.message);break
      case 'report':ui.report(m.message);break
      case 'save':
        try{ui.save(m.json)}catch(e){ui.report(String(e))}
        break
      case 'ring':ui.ring();break
      case 'bell':ui.scheduleBell(m.at);break
    }
  }

  try{
    if(typeof Worker==='undefined'||typeof OffscreenCanvas==='undefined'||typeof createImageBitmap==='undefined')
      throw Error('Worker or OffscreenCanvas unavailable')
    if(!entry.src)bootstrap=URL.createObjectURL(new Blob([entry.textContent!],{type:'text/javascript'}))
    worker=new Worker(entry.src||bootstrap!,{name:'nuo-ui'})
    worker.onmessage=ev=>{try{receive(ev)}catch(e){stop(String(e))}}
    worker.onerror=ev=>{ev.preventDefault();stop(ev.message||'Worker failed')}
    worker.onmessageerror=()=>stop('Worker message could not be decoded')
    startup=window.setTimeout(()=>stop('Worker startup timed out'),25000)
    post({type:'boot',core:binary('scene.wasm'),app:source('app.js')})
  }catch(error){stop(String(error))}
  return close
}
