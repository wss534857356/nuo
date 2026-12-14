import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { setImmediate as flush } from 'node:timers/promises'
import { fromWasm } from '@paper/core'
import { applySceneFrame, createController, decodeFrame, encodeFrame, encodeSceneFrame,
  FrameDecoder, Rejection, sceneDelta, snapshot, type Replace, type Scene } from '@paper/protocol'

const wasm=readFileSync(new URL('../../build/unified/scene.wasm',import.meta.url))
const rect=(id:number,x=id)=>({id,x,y:0,width:1,height:1,fill:'#447788ff'})
const stamp=(revision:number)=>({session:1,view:9,revision})
const scene=(n:number):Scene=>({viewBox:[0,0,5000,10],rects:Array.from({length:n},(_,i)=>rect(i+1))})
const first=snapshot(stamp(1),scene(1000))

test('mutation | 1,000 records, one changed position or order takes 72 bytes and shares untouched records',()=>{
  const next={...first,revision:2,rects:first.rects.slice()}
  next.rects[499]={...next.rects[499],x:15}
  const packet=encodeSceneFrame(first,next)
  assert.equal(packet.length,72)
  const decoder=new FrameDecoder()
  const frames=[...decoder.push(packet.slice(0,17)),...decoder.push(packet.slice(17))]
  decoder.finish()
  assert.equal(frames.length,1)
  assert.deepEqual(encodeFrame(decodeFrame(frames[0])),packet)
  const active=applySceneFrame(first,packet)
  assert.deepEqual(active,next)
  assert.equal(active.rects[498],first.rects[498])
  assert.equal(first.rects[499].x,500)
  const rotated={...active,revision:3,rects:[...active.rects.slice(1),active.rects[0]]}
  assert.equal(encodeSceneFrame(active,rotated).length,72)
  assert.deepEqual(applySceneFrame(active,encodeSceneFrame(active,rotated)),rotated)
  assert.equal(encodeSceneFrame(first,{...first,revision:4}).length,40)
  assert.equal(sceneDelta(first,{...next,viewBox:[0,0,20,20]}),null)
  assert.equal(sceneDelta(first,{...next,session:2}),null)
  assert.equal(sceneDelta(first,{...next,rects:next.rects.map(r=>({...r,width:2}))}),null)
})

test('mutation | mixed edits preserve draw order and reject stale, duplicate or missing IDs',()=>{
  const next={...first,revision:5,rects:first.rects.slice()}
  next.rects.splice(0,2)
  next.rects.splice(8,0,{...first.rects[0],id:2001})
  next.rects.splice(6,0,...next.rects.splice(32,1))
  const packet=encodeSceneFrame(first,next)
  assert.equal(packet.length,40+8+64)
  assert.deepEqual(applySceneFrame(first,packet),next)
  for (const base of [null,{...first,revision:2},{...first,view:3},{...first,session:2}])
    assert.throws(()=>applySceneFrame(base,packet),Rejection)
  for(const [offset,value] of [[28,998],[32,0xffffffff],[40,12345],[40,2],[48,9],[52,2],[76,4]]){
    const corrupt=packet.slice()
    new DataView(corrupt.buffer).setUint32(offset,value,true)
    assert.throws(()=>applySceneFrame(first,corrupt),Rejection,'offset '+offset)
  }
  assert.deepEqual(first,snapshot(stamp(1),scene(1000)))
})

test('mutation | controller coalesces against Activated, aborts failed swaps and reconnects from a full frame',async t=>{
  const core=fromWasm(wasm), errors:Error[]=[]
  let session=0, release!:()=>void
  const packets:number[][]=[]
  let active:Replace|null=null
  let called=0
  const ui=createController({core,sceneMutations:true,view:9,nextSession:()=>++session,error:e=>errors.push(e),
    prepare(data){
      const f=decodeFrame(data.bytes)
      packets.push([f.session,f.revision,f.kind,f.kind===6?f.baseRevision:0,data.bytes.length])
      const candidate=applySceneFrame(active,data.bytes)
      if(f.revision===2 && f.session===1) return new Promise<()=>void>(ok=>{release=()=>ok(()=>{active=candidate})})
      if(f.revision===5) throw Error('paint failed')
      return ()=>{active=candidate}
    }})
  t.after(()=>ui.dispose())
  function submit(x:number,tag=x){
    ui.submit({viewBox:first.viewBox,rects:[rect(1),{...rect(2,x),label:'press '+tag,onPress:()=>{called=tag}},rect(3)]})
  }
  submit(2);await flush()
  submit(10);await flush()
  submit(12);submit(14)
  assert.equal(ui.hit(2,0),2)
  release();await flush()
  assert.deepEqual(packets,[[1,1,1,0,128],[1,2,6,1,72],[1,4,6,2,72]])
  assert.equal(ui.hit(14,0),2)
  submit(16);await flush()
  assert.equal(errors.length,1)
  assert.match(errors[0].message,/paint failed/)
  assert.equal(ui.hit(14,0),2)
  submit(14,33);await flush()
  assert.deepEqual(packets.at(-1),[1,6,6,4,40])
  assert.equal(ui.press(stamp(4),2,1),false)
  assert.equal(ui.press(stamp(6),2,1),true)
  assert.equal(called,33)
  ui.recover();await flush()
  assert.deepEqual(packets.at(-1),[2,1,1,0,128])
  assert.equal(ui.hit(14,0),2)
})

test('mutation | both the presenter and Core must opt in',async()=>{
  for(const [caps,optIn] of [[7,true],[15,false]] as const){
    const kinds:number[]=[]
    const ui=createController({core:{...fromWasm(wasm),capabilities:()=>caps},view:9,nextSession:()=>1,
      sceneMutations:optIn,error:err=>assert.fail(err),prepare:data=>()=>{kinds.push(data.bytes[4])}})
    ui.submit(scene(8));await flush()
    ui.submit(scene(8));await flush()
    assert.deepEqual(kinds,[1,1])
    ui.dispose()
  }
})
