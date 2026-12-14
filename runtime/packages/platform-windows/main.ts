import {closeTimers} from './timers.ts'
import {install} from '@nuo/runtime/boot'
import type { DragPatch, Host } from '@nuo/runtime/host'

interface NativeBridge {
  Schedule(id:number,ms:number):void
  Cancel(id:number):void
  Version():number
  Capabilities():number
  Create(session:number,view:number):number
  Destroy(slot:number):void
  Stage(slot:number,bytes:Uint8Array,valid:boolean):number
  Activate(slot:number,revision:number):number
  Abort(slot:number,revision:number):number
  Hit(slot:number,revision:number,x:number,y:number):number
  Layout(input:Uint8Array,output:Uint8Array):number
  TextLayout(input:Uint8Array,output:Uint8Array):number
  MeasureRuns(texts:string,fontSize:number,weight:number):string
  Graphemes(text:string):string
  DragBegin(input:Uint8Array):number
  DragMove(x:number,y:number,output:Uint8Array):number
  DragEnd():void
  PatchDrag(json:string):void
  PatchMotion(json:string):void
  MotionNow():number
  ReduceMotion():boolean
  RequestFrame():void
  CancelFrame():void
  Width():number
  Height():number
  Measure(request:string):string
  Now():number
  Load():string
  Save(value:string):void
  Ring():void
  Mount(json:string):void
  Present(token:number,packet:Uint8Array,semantics:string,backdrops:string):void
  Report(message:string):void
}

declare global {
  var native:NativeBridge
  var __event:(json:string)=>void
  var __timer:(id:number)=>void
  var __frame:()=>void
  var __dispose:()=>void
}
let textEpoch=0
let nextFrame:(()=>void) | undefined
globalThis.__frame=()=>{
  const tick=nextFrame
  nextFrame=undefined
  tick?.()
}
const host:Host={
  widgetBackdrops:true,sceneBackdrops:true,
  motion:{
    now:()=>native.MotionNow(),
    reduced:()=>native.ReduceMotion(),
    request:tick=>{nextFrame=tick;native.RequestFrame()},
    cancel:()=>{nextFrame=undefined;native.CancelFrame()},
    patch:patches=>native.PatchMotion(JSON.stringify(patches)),
  },
  sceneMutations:true,
  core:{
    version:()=>native.Version(),
    capabilities:()=>native.Capabilities(),
    create:(s,v)=>native.Create(s,v),
    destroy:slot=>native.Destroy(slot),
    stage:(slot,bytes,ok)=>native.Stage(slot,bytes,ok),
    activate:(slot,r)=>native.Activate(slot,r),
    abort:(slot,r)=>native.Abort(slot,r),
    hit:(slot,r,x,y)=>native.Hit(slot,r,x,y),
    layout:(input,output)=>native.Layout(input,output),
    text:(input,output)=>native.TextLayout(input,output),
    drag:{
      begin:(input:Uint8Array)=>native.DragBegin(input),
      move:(x:number,y:number,output:Uint8Array)=>native.DragMove(x,y,output),
      end:()=>native.DragEnd(),
    },
  },
  viewport:()=>({width:native.Width(),height:native.Height()}),
  fontFamily:()=>'"Segoe UI","Microsoft YaHei UI"',
  measure:node=>JSON.parse(native.Measure(JSON.stringify(node))),
  measureRuns:(texts,fontSize,weight)=>JSON.parse(native.MeasureRuns(JSON.stringify(texts),fontSize,weight)),
  graphemes:text=>JSON.parse(native.Graphemes(text)),
  textEpoch:()=>textEpoch,
  render:frame=>native.Mount(JSON.stringify(frame)),
  patchDrag:(patch:DragPatch)=>native.PatchDrag(JSON.stringify(patch)),
  present:(token,d)=>native.Present(token,d.bytes,JSON.stringify(d.semantics),JSON.stringify(d.backdrops??[])),
  now:()=>native.Now(),
  load:()=>native.Load()||'',
  save:value=>native.Save(value),
  ring:()=>native.Ring(),
  scheduleBell:()=>{}, // WPF dispatcher keeps running while minimized.
  report:message=>native.Report(message),
  dispose:closeTimers,
}
const app=install(()=>host,e=>native.Report(String(e)))
globalThis.__event=json=>{
  const event=JSON.parse(json)
  if(event.kind==='resize' && Number.isInteger(event.textEpoch)) textEpoch=event.textEpoch
  app.send(event)
}
globalThis.__dispose=app.dispose
