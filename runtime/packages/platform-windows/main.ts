import {closeTimers} from './timers.ts'
import {install} from '@paper/runtime/boot'
import type { DragPatch, Host } from '@paper/runtime/host'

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
  DragBegin(input:Uint8Array):number
  DragMove(x:number,y:number,output:Uint8Array):number
  DragEnd():void
  PatchDrag(json:string):void
  Width():number
  Height():number
  Measure(request:string):string
  Now():number
  Load():string
  Save(value:string):void
  Ring():void
  Mount(json:string):void
  Present(token:number,packet:Uint8Array,semantics:string):void
  Report(message:string):void
}

declare global {
  var native:NativeBridge
  var __event:(json:string)=>void
  var __timer:(id:number)=>void
  var __dispose:()=>void
}
const host:Host={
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
    drag:{
      begin:(input:Uint8Array)=>native.DragBegin(input),
      move:(x:number,y:number,output:Uint8Array)=>native.DragMove(x,y,output),
      end:()=>native.DragEnd(),
    },
  },
  viewport:()=>({width:native.Width(),height:native.Height()}),
  measure:node=>JSON.parse(native.Measure(JSON.stringify(node))),
  render:frame=>native.Mount(JSON.stringify(frame)),
  patchDrag:(patch:DragPatch)=>native.PatchDrag(JSON.stringify(patch)),
  present:(token,d)=>native.Present(token,d.bytes,JSON.stringify(d.semantics)),
  now:()=>native.Now(),
  load:()=>native.Load()||'',
  save:value=>native.Save(value),
  ring:()=>native.Ring(),
  scheduleBell:()=>{}, // WPF dispatcher keeps running while minimized.
  report:message=>native.Report(message),
  dispose:closeTimers,
}
const app=install(()=>host,e=>native.Report(String(e)))
globalThis.__event=json=>app.send(JSON.parse(json))
globalThis.__dispose=app.dispose
