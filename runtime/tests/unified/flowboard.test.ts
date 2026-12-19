import assert from 'node:assert/strict'
import test from 'node:test'
import {size, reduce, initial, ids, locate, moving, port, curve, type Id, type State, type Side} from '../../../example/react/flowboard/graph.ts'

const start = ():State=>({graph:initial,past:[]})
test('Flowboard: titles belong to each card, share drag history and skip no-op edits',()=>{
  const original=start()
  const rename=(s:State,value:string)=>reduce(s,{type:'rename',id:'c',value,original:'产品方案'})
  assert.equal(rename(original,'   '),original)
  assert.equal(rename(original,'产品方案'),original)
  const edited=rename(original,'  中文\r\n标题  ')
  assert.deepEqual(edited.graph.titles,{c:'中文 标题'})
  assert.equal(edited.graph.positions,initial.positions)
  assert.equal(rename(edited,'中文 标题'),edited)
  const drag=pointer(size(1140,740),'c')
  const moved=drag(drag(edited,'down',500,320),'up',580,360)
  assert.equal(moved.graph.titles?.c,'中文 标题')
  const restored=reduce(moved,{type:'undo'})
  assert.equal(restored.graph,edited.graph)
  assert.equal(reduce(restored,{type:'undo'}).graph,initial)
  assert.equal(rename(original,'A'.repeat(79)+'😀').graph.titles?.c,'A'.repeat(79))
})
function pointer(s:ReturnType<typeof size>,id:Id,side?:Side) {
  return (state:State,phase:'down'|'move'|'up'|'cancel',x:number,y:number)=>
    reduce(state,{type:'drag',size:s,id,side,event:{phase,x,y:y+s.top}})
}

test('Flowboard: initial cards fit both orientations and retain the exact grab point',()=>{
  for(const w of [296,320,390,430,535,539,540,620,739,740,1100,1700]){
    for(const h of [451,490,610,746,844,1280]){
      const s=size(w,h)
      for(const id of ids){
        const a=locate(initial,id,s)
        assert.ok(a.x>=0 && a.y>=0 && a.x+s.w<=w && a.y+s.h<=s.bottom-80)
        for(const other of ids.filter(k=>k!==id)){
          const b=locate(initial,other,s)
          assert.ok(Math.abs(a.x-b.x)>=s.w+10 || Math.abs(a.y-b.y)>=s.h+10, w+'x'+h)
        }
        const drag=pointer(s,id)
        const down=drag(start(),'down',a.x+20,a.y+24)
        const dx=(a.x+s.w/2>w/2?-1:1)*11
        const dy=(a.y+s.h/2>s.bottom/2?-1:1)*13
        const moved=drag(down,'move',a.x+20+dx,a.y+24+dy)
        const preview=locate(moving(initial,moved.drag!),id,s)
        assert.ok(Math.abs(preview.x-a.x-dx)<1e-6 && Math.abs(preview.y-a.y-dy)<1e-6)
        assert.equal(drag(moved,'cancel',0,0).graph,initial)
      }
    }
  }
})

test('Flowboard: port-to-port linking, clipping, invalid targets and gesture history',()=>{
  const s=size(1100,740)
  const drag=pointer(s,'c','r')
  const end=port(initial,'e','l',s)
  const down=()=>drag(start(),'down',500,320)
  const linked=drag(down(),'up',end.x,end.y)
  assert.deepEqual(linked.graph.links.at(-1),{from:'c',out:'r',to:'e',into:'l'})
  for (const id of ['c','b','d'] as const) {
    const p=locate(initial,id,s)
    assert.equal(drag(down(),'up',p.x+30,p.y+20).graph,initial)
  }
  assert.equal(drag(down(),'up',-300,100).past.length,0)
  const move=pointer(s,'e')
  let next=move(linked,'down',end.x,end.y)
  for (let n=1;n<=120;n++) next=move(next,'move',end.x+n,end.y+n)
  const moved=move(next,'up',1e4,1e4)
  assert.deepEqual(moved.graph.positions.e,{u:1,v:1})
  assert.equal(moved.past.length,2)
  assert.equal(reduce(moved,{type:'undo'}).graph,linked.graph)
  assert.equal(reduce(linked,{type:'undo'}).graph,initial)
})

test('Flowboard: every port orientation has a finite path, including reversed and aligned routes',()=>{
  for (const s of [size(1280,740),size(390,844)]) {
    for (const from of ids) for(const to of ids) for(const out of ['l','r'] as const)
      for(const into of ['l','r'] as const) {
        const d=curve(port(initial,from,out,s),out,port(initial,to,into,s),into,s)
        assert.doesNotMatch(d,/NaN|Infinity/)
        assert.match(d,/^M.*C.*M.*L/)
      }
  }
})
