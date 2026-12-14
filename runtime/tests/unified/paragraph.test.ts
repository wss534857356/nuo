import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fromWasm } from '@paper/core'
import { compute, type TreeNode } from '@paper/renderer'
import type { Host } from '@paper/protocol/host'

const binary=readFileSync(new URL('../../build/unified/scene.wasm', import.meta.url))
const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'})
function graphemes(text:string) {return Array.from(segmenter.segment(text),s=>s.segment)}
function fixture(engine:'ptx1'|'default'='ptx1'){
  const counts={measure:0,fit:0,segments:0,epoch:0}
  const wasm=fromWasm(binary)
  const host:Host={
    viewport:()=>({width:320,height:200}),now:()=>0,load:()=>'',save(){},ring(){},scheduleBell(){},
    report(msg){assert.fail(msg)},dispose(){},render(){},present(){},
    core:{...wasm,text(input:Uint8Array,output:Uint8Array){counts.fit++;return wasm.text(input,output)}},
    measure:()=>({width:30,height:15}),
    textEpoch:()=>counts.epoch,
    graphemes(text:string){counts.segments++;return graphemes(text)},
    measureRuns(texts,size){
      counts.measure++
      return texts.map(s=>graphemes(s).length*size)
    },
  }
  function draw(text:string,width=60,extra:Record<string,unknown>={},height=200){
    const leaf:TreeNode={type:'text',token:3,props:{text,...(engine==='ptx1'?{textEngine:engine}:{}),wrap:true,fontSize:10,lineHeight:20,...extra},children:[],hidden:false}
    const root:TreeNode={type:'window',token:1,props:{title:'layout',align:'stretch'},hidden:false,children:[
      {type:'column',token:2,props:{align:'stretch',gap:3},children:[leaf,
        {type:'stack',token:4,props:{height:8},children:[],hidden:false}],hidden:false}
    ]}
    if(extra.flex) root.children=[leaf]
    const nodes=compute(host,root,width,height).frame.nodes
    const node=nodes.find(n=>n.token===3)!
    return {node,paragraph:node.paragraph!,lines:node.paragraph!.lines.map(l=>l.text),after:nodes[3]}
  }
  return {counts,draw}
}

test('Pretext | default line layout, truncation, cache invalidation and opt-in PTX1', t=>{
  // Exercise the actual npm package with deterministic font metrics in Node.
  const original=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas')
  let measures=0
  class Canvas {
    getContext(){
      return {font:'',measureText(text:string){measures++;return {width:graphemes(text).length*10}}}
    }
  }
  Object.defineProperty(globalThis,'OffscreenCanvas',{value:Canvas,configurable:true})
  t.after(()=>{
    if(original)Object.defineProperty(globalThis,'OffscreenCanvas',original)
    else Reflect.deleteProperty(globalThis,'OffscreenCanvas')
  })
  const {draw,counts}=fixture('default')
  const first=draw('abc def ghi',60,{padding:[3,10]})
  assert.equal(first.paragraph.engine,'pretext')
  assert.deepEqual(first.lines,['abc','def','ghi'])
  assert.equal(first.after.y,69)
  assert.deepEqual(first.paragraph.lines.map(l=>[l.x,l.y]),[[10,3],[10,23],[10,43]])
  const initial=measures
  assert.ok(initial>0)
  assert.deepEqual(draw('abc def ghi',90).lines,['abc def','ghi'])
  assert.equal(draw('abc def ghi',60,{padding:[3,10],color:'#ff2288'}).paragraph,first.paragraph)
  assert.equal(measures,initial)
  counts.epoch++
  draw('abc def ghi',60)
  assert.ok(measures>initial)
  assert.deepEqual(draw('',10).lines,[''])
  assert.deepEqual(draw('甲\r\n\n乙\n',20).lines,['甲','','乙',''])
  assert.deepEqual(draw('甲乙丙丁戊',34,{textAlign:'justify'}).paragraph.lines[0].runs?.map(r=>r.x),[0,12,24])
  assert.equal(draw('test',70,{textAlign:'right'}).paragraph.lines[0].x,30)
  assert.equal(draw('test',70,{textAlign:'center'}).paragraph.lines[0].x,15)
  assert.deepEqual(draw('a    b\tc',30,{wrap:false,overflow:'ellipsis'}).lines,['a…'])
  assert.deepEqual(draw('a  b c',30,{wrap:false,overflow:'clip'}).lines,['a b'])
  assert.deepEqual(draw('甲乙',5,{wrap:false,overflow:'ellipsis'}).lines,[''])
  assert.deepEqual(draw('👨‍👩‍👧‍👦abc',20,{wrap:false,overflow:'ellipsis'}).lines,['👨‍👩‍👧‍👦…'])
  assert.deepEqual(draw('ab\ncd',40,{maxLines:1,overflow:'ellipsis'}).lines,['ab…'])
  assert.deepEqual(draw('helloDearFriends',30,{height:160,maxHeight:40,overflow:'ellipsis'}).lines,['hel','lo…'])
  assert.equal(draw('一二三',30,{maxLines:1,overflow:'ellipsis'}).paragraph.truncated,false)
  assert.equal(draw('hello '.repeat(4000),60,{maxLines:2,overflow:'ellipsis'}).lines.length,2)
  assert.equal(counts.fit,0)
  assert.equal(draw('abc def ghi',60,{textEngine:'ptx1'}).paragraph.engine,'ptx1')
  assert.equal(counts.fit,1)
  assert.equal(draw('abc',60,{textEngine:'pretext'}).paragraph.engine,'pretext')
  assert.throws(()=>draw('hello',60,{textEngine:'invalid'}),/Unknown text engine/)
})

test('paragraph | width feedback reflows parent, padding and following siblings on a single pass',()=>{
  const {draw}=fixture()
  const d=draw('abc def ghi',60,{padding:[3,10]})
  assert.deepEqual(d.lines,['abc','def','ghi'])
  assert.equal(d.node.height,66)
  assert.equal(d.after.y,69)
  assert.deepEqual(d.paragraph.lines.map(l=>[l.x,l.y]),[[10,3],[10,23],[10,43]])
  assert.equal(draw('abc def ghi',130,{padding:[3,10]}).after.y,29)
})

test('paragraph | resize, recolor, return to width, change font and reload fonts',()=>{
  const {counts,draw}=fixture()
  const first=draw('abc def ghi',60)
  assert.equal(draw('abc def ghi',60,{color:'#FF0044'}).paragraph,first.paragraph)
  assert.deepEqual(draw('abc def ghi',90).lines,['abc def','ghi'])
  assert.equal(draw('abc def ghi',60).paragraph,first.paragraph)
  assert.deepEqual(counts,{measure:1,segments:1,fit:2,epoch:0})
  draw('abc def ghi',60,{weight:700})
  counts.epoch++
  draw('abc def ghi',60)
  assert.deepEqual(counts,{measure:3,segments:3,fit:4,epoch:1})
})

test('paragraph | grapheme boundaries, CJK punctuation, hard breaks, long words and ellipsis',()=>{
  const {draw}=fixture()
  assert.deepEqual(draw('一二三，四五',30).lines,['一二','三，四','五'])
  assert.deepEqual(draw('家庭👩‍👩‍👧‍👧🇨🇳👍🏽é',20).lines,['家庭','👩‍👩‍👧‍👧🇨🇳','👍🏽é'])
  assert.deepEqual(draw('甲\r\n\n乙\n',20).lines,['甲','','乙',''])
  assert.deepEqual(draw('abcdefghi',40,{overflow:'ellipsis',maxLines:2}).lines,['abcd','efg…'])
  assert.deepEqual(draw('a    b\tc',30,{wrap:false,overflow:'ellipsis'}).lines,['a…'])
  assert.deepEqual(draw('甲乙',5,{wrap:false,overflow:'ellipsis'}).lines,[''])
  assert.throws(()=>draw('a',40,{maxLines:0}),/style/)
  assert.throws(()=>draw('a',40,{lineHeight:Infinity}),/style/)
  assert.throws(()=>draw('a'.repeat(16385)),/graphemes/)
})

test('paragraph | justify distributes only internal gaps; last line and fixed size honor alignment',()=>{
  const {draw}=fixture()
  const result=draw('甲乙丙丁戊',34,{textAlign:'justify'})
  assert.deepEqual(result.paragraph.lines[0].runs?.map(r=>r.x),[0,12,24])
  assert.equal(result.paragraph.lines[1].runs,undefined)
  assert.equal(draw('test',70,{textAlign:'center'}).paragraph.lines[0].x,15)
  assert.equal(draw('test',70,{textAlign:'right'}).paragraph.lines[0].x,30)
  const word='helloDearFriends'
  const flexible=draw(word,30,{height:0,flex:1,overflow:'ellipsis'})
  assert.equal(flexible.node.height,200)
  assert.equal(flexible.lines.length,6)
  assert.equal(flexible.paragraph.truncated,false)
  const clamped=draw(word,30,{height:160,maxHeight:40,overflow:'ellipsis'})
  assert.deepEqual(clamped.lines,['hel','lo…'])
  assert.equal(clamped.paragraph.truncated,true)
  assert.equal(draw(word,30,{height:40,overflow:'clip'}).paragraph.truncated,true)
})
