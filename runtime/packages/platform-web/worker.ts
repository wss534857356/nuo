import type {CanvasKit} from 'canvaskit-wasm'
import { loadWasm } from '@nuo/core'
import { install } from '@nuo/runtime/boot'
import type { Host } from '@nuo/runtime/host'
import { workerScenes } from './worker-scenes.ts'
import type { Environment, SendMain, ToWorker, WorkerScript } from './worker-protocol.ts'

type DrawingSource=Extract<ToWorker,{type:'drawing'}>
const scope=globalThis as unknown as {
  postMessage:SendMain
  importScripts(...urls:string[]):void
  onmessage:(event:MessageEvent<ToWorker>)=>void
}
async function bytes(url:string) {
  const response=await fetch(url,{signal:AbortSignal.timeout(20000)})
  if(!response.ok)throw Error('WebAssembly HTTP '+response.status)
  return response.arrayBuffer()
}

// file:// pages and their workers have distinct opaque origins. Create the
// script URL in the realm that imports it, then revoke it synchronously.
function loadScript(script:WorkerScript) {
  if('url' in script)return scope.importScripts(script.url)
  const url=URL.createObjectURL(new Blob([script.source],{type:'text/javascript'}))
  try{scope.importScripts(url)}finally{URL.revokeObjectURL(url)}
}

export function installWorker(){
  const send:SendMain=(msg,transfer)=>scope.postMessage(msg,transfer)
  const fail=(error:unknown)=>send({type:'fatal',message:String(error)})
  let runtime:ReturnType<typeof install>|undefined
  let env:Environment, seq=0, saved=''
  let connect:()=>void
  const connected=new Promise<void>(ok=>{connect=ok})
  let resources:((s:DrawingSource)=>void)|undefined
  let drawing:Promise<CanvasKit>|undefined
  async function initialize(){
    const file=await new Promise<DrawingSource>(ok=>{resources=ok;send({type:'drawing'})})
    if(typeof globalThis.CanvasKitInit!=='function')loadScript(file.script)
    const blob=URL.createObjectURL(new Blob([await bytes(file.binary)],{type:'application/wasm'}))
    try{return await globalThis.CanvasKitInit({locateFile:()=>blob})}
    finally{URL.revokeObjectURL(blob)}
  }
  const scenes=workerScenes(send,()=>drawing??=initialize().catch(e=>{drawing=undefined;throw e}))

  async function boot(msg:Extract<ToWorker,{type:'boot'}>){
    const ctx=new OffscreenCanvas(1,1).getContext('2d')
    if(!ctx || typeof createImageBitmap!=='function')throw Error('Worker rendering unsupported')
    const core=await loadWasm(await bytes(msg.core))
    let segmenter:Intl.Segmenter|undefined
    const host:Host={
      delegateMotion:true, sceneBackdrops:true, widgetBackdrops:true,
      core,viewport:()=>({width:env.width,height:env.height}),
      fontFamily:()=>env.font,textLocale:()=>env.locale,textEpoch:()=>env.textEpoch,
      measure({text='',weight=400,fontSize=16}){
        ctx.font=weight+' '+fontSize+'px '+env.font
        return {width:Math.ceil(ctx.measureText(text).width),height:Math.ceil(fontSize*1.3)}
      },
      measureRuns(texts,size,weight){
        ctx.font=weight+' '+size+'px '+env.font
        return texts.map(s=>ctx.measureText(s).width)
      },
      graphemes(text){
        segmenter??=new Intl.Segmenter(undefined,{granularity:'grapheme'})
        return Array.from(segmenter.segment(text),s=>s.segment)
      },
      now:Date.now,
      load:()=>saved,
      save(json){saved=json;send({type:'save',json})},
      ring:()=>send({type:'ring'}),
      scheduleBell:at=>send({type:'bell',at}),
      report:message=>send({type:'report',message}),
      render(frame){
        send({type:'frame',seq,frame})
        scenes.update(frame,env.density)
      },
      patchDrag:patch=>send({type:'patch',patch}),
      sceneMutations:true,sceneTimeoutMs:45000,
      preparePresent:scenes.prepare,
      present(){throw Error('Expected an asynchronous presenter')},
      dispose:scenes.dispose
    }
    runtime=install(async (_events,meta)=>{
      send({type:'mount',meta})
      await connected
      return host
    },fail)
    send({type:'ready'})
    loadScript(msg.app)
  }
  scope.onmessage=({data:m})=>{
    try{
      switch(m.type){
        case 'boot':void boot(m).catch(fail);break
        case 'connect':env=m.env;saved=m.saved;scenes.transparency(m.reduced);connect();break
        case 'transparency':scenes.transparency(m.reduced);break
        case 'drawing':resources?.(m);resources=undefined;break
        case 'ack':scenes.ack(m.id,m.error);break
        case 'event':
          if(m.env)env=m.env
          seq=m.seq
          runtime?.send(m.event)
          if(m.event.kind==='drag' && m.event.phase==='move')send({type:'move',seq})
          break
      }
    }catch(error){fail(error)}
  }
}
