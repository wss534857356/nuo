import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { ids, initial, size, locate, port, curve, moving, reduce } from './reference.ts'
import { settle } from './harness.mjs'

// Independent of the installed application: reference.ts was frozen alongside
// the old Web package. Compare all five boxes, sockets and routes, including
// numeric Bezier control points. Never call the application's reducer in-page.
function inspect() {
  const byId = id => document.querySelector('[data-testid="' + id + '"]')
  const bounds = el => {
    const r = el.getBoundingClientRect()
    return [r.x, r.y, r.width, r.height]
  }
  const boxes = {}
  for (const id of 'abcde') {
    const card = byId('card-' + id)
    const hit = bounds(card)
    // Check the visible row in addition to the transparent drag target.
    let body = card.previousElementSibling
    while (body) {
      const b = bounds(body)
      if (body.dataset.kind === 'box' && b[2] === hit[2] && b[3] === hit[3]) break
      body = body.previousElementSibling
    }
    if (!body) throw Error('Missing card body ' + id)
    boxes[id] = { hit, body: bounds(body), l: bounds(byId('port-' + id + '-l')), r: bounds(byId('port-' + id + '-r')) }
  }
  const paths = {}
  for (const el of document.querySelectorAll('[data-testid^=edge-]')) {
    const path = el.querySelector('path')
    const m = path.getScreenCTM()
    paths[el.dataset.testid] = { d: path.getAttribute('d'), origin: [m.e, m.f], axes:[m.a,m.b,m.c,m.d] }
  }
  return { boxes, paths }
}

const close = (actual, expected, msg, tolerance = .025) => {
  assert.equal(actual.length, expected.length, msg)
  for (let i = 0; i < expected.length; ++i) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= tolerance, msg + ' ' + JSON.stringify({actual,expected}))
  }
}
const tokens = s => s.match(/[MLCZ]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)
export async function checkFrame(page, graph, s, label) {
  const {boxes,paths} = await page.evaluate(inspect)
  for (const id of ids) {
    const {x,y} = locate(graph,id,s)
    for (const el of ['hit','body']) close(boxes[id][el],[x,s.top+y,s.w,s.h],label+' '+id+' '+el)
    for (const side of ['l','r']) {
      const p = port(graph,id,side,s)
      close(boxes[id][side],[p.x-17,s.top+p.y-17,34,34],label+' '+id+' '+side)
    }
  }
  assert.equal(Object.keys(paths).length,graph.links.length,label)
  for (const {from,to,out,into} of graph.links) {
    const key = 'edge-'+from+'-'+to
    const expected = curve(port(graph,from,out,s),out,port(graph,to,into,s),into,s)
    const actual = paths[key]
    assert.ok(actual,key)
    close(actual.origin,[0,s.top],label+' '+key+' origin')
    close(actual.axes,[1,0,0,1],label+' '+key+' axes')
    const a=tokens(actual.d), b=tokens(expected)
    assert.equal(a.length,b.length,label+' '+key+' '+actual.d+' vs '+expected)
    for(let i=0;i<b.length;i++) {
      if(/[MLCZ]/.test(b[i])) assert.equal(a[i],b[i],label+' '+key)
      else assert.ok(Math.abs(Number(a[i])-Number(b[i])) <= .0101,
        label+' '+key+' '+actual.d+' vs '+expected)
    }
  }
  return {label, center:boxes.c.hit.slice(0,2), edges:Object.keys(paths).length,
    digest:createHash('sha256').update(JSON.stringify({boxes,paths})).digest('hex').slice(0,16)}
}

const diff = (end,start) => Object.fromEntries(Object.keys(end).map(k=>[k,end[k]-start[k]]))
export async function regression(session,target,viewport,out) {
  const {page,close} = await session.open(target,viewport,true)
  const s=size(viewport.width,viewport.height), touch=s.vertical
  const label=target+'-'+(touch?'portrait':'desktop')
  const cdp=await page.context().newCDPSession(page)
  const counts=()=>page.evaluate(()=>window.callCounts)
  const point=(x,y)=>({x,y})
  const center=(graph,id)=>{
    const p=locate(graph,id,s)
    return [Math.round(p.x+s.w/2),Math.round(p.y+s.top+s.h/2)]
  }
  async function pointer(phase,xy) {
    if (touch) {
      await cdp.send('Input.dispatchTouchEvent',{type:'touch'+phase,
        touchPoints:xy?[{x:xy[0],y:xy[1],id:2}]:[]})
    } else if (phase==='Start') { await page.mouse.move(...xy); await page.mouse.down() }
    else if (phase==='Move') await page.mouse.move(...xy)
    else await page.mouse.up()
    await settle(page)
  }
  const frames=[]
  const inspect=async (graph,label)=>frames.push(await checkFrame(page,graph,s,label))
  const undo=async()=>{await page.getByTestId('undo').click();await settle(page)}
  const gestures=[]
  async function drag(graph,id,name,points,stop='End') {
    const [cx,cy]=center(graph,id)
    const origin=point(cx+13,cy-7) // not centered; every move stays anchored here
    const before=await counts()
    await pointer('Start',[origin.x,origin.y])
    const down=await counts()
    let modified
    for (const [dx,dy] of points) {
      const now=point(origin.x+dx,origin.y+dy)
      await pointer('Move',[now.x,now.y])
      modified=moving(graph,{id,size:s,origin,now})
      await inspect(modified,name+' '+dx+','+dy)
    }
    const moved=await counts()
    if (name==='anchor') await page.screenshot({path:join(out,label+'.png')})
    if(stop==='Escape')await page.keyboard.press('Escape')
    if(stop==='blur')await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
    await pointer(stop==='Cancel'?'Cancel':'End')
    const after=await counts()
    const deltas={name,down:diff(down,before),move:diff(moved,down),end:diff(after,moved)}
    gestures.push(deltas)
    assert.equal(deltas.move.inputs,points.length,JSON.stringify(deltas))
    assert.equal(deltas.move.pui_layout,target==='before'?points.length:0,JSON.stringify(deltas))
    assert.equal(deltas.move.pdg_move,target==='before'?0:points.length,JSON.stringify(deltas))
    const final=stop==='End'?modified:graph
    await inspect(final,name+' '+stop)
    return final
  }
  try {
    await inspect(initial,'initial')
    const moved=await drag(initial,'c','anchor',[[27,21],[-41,63],[32,-32],[45,23]])
    await drag(moved,'c','second',[[-22,-32],[-39,19]])
    await undo();await inspect(moved,'undo second')
    await undo();await inspect(initial,'undo first')
    const [cx,cy]=center(initial,'c')
    await drag(initial,'c','clamp',[[3-cx-13,4-cy+7],[s.width-cx-15,s.height-cy+4],[20,40]])
    await undo();await inspect(initial,'undo clamp')
    await drag(initial,'a','abort',[[32,45]],touch?'Cancel':'Escape')
    if (!touch) await drag(initial,'b','blur',[[62,-30]],'blur')
    assert.ok(await page.getByTestId('undo').isDisabled(),'cancel created an undo entry')
    const from=port(initial,'c','r',s), [x,y]=center(initial,'e')
    const start=[Math.round(from.x),Math.round(from.y+s.top)]
    await pointer('Start',start)
    await pointer('Move',[x,y])
    await page.getByTestId('preview').waitFor()
    await pointer('End')
    const link=(state,phase,x,y)=>reduce(state,{type:'drag',size:s,id:'c',side:'r',event:{phase,x,y}})
    const linked=link(link({graph:initial,past:[]},'down',...start),'up',x,y).graph
    assert.equal(linked.links.length,4)
    await inspect(linked,'new connector')
    await drag(linked,'c','four-edges',[[45,22],[18,-34]])
    await undo();await inspect(linked,'undo movement')
    await undo();await inspect(initial,'undo connector')
    return {label,viewport,frames,gestures}
  } finally {await close()}
}
