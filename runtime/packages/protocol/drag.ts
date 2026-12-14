import type { DragPatch } from './host.ts'

// The layer origin and its bounds are in parent coordinates. Endpoints are
// local to the Path. Only a translation crosses these coordinate systems.
type Point = { x:number; y:number }
export type DragPreview = {
  layer:string
  minLeft:number; maxLeft:number; minTop:number; maxTop:number
  routing?:{ vertical:boolean; span:number; half:number }
}
type Endpoint = Point & { layer:string; side:'l'|'r' }
export type DragConnection = { from:Endpoint; to:Endpoint }

// PDG1 is sent once per gesture. No strings, JS object IDs or closures cross
// the Core boundary. The runtime holds the corresponding host tokens.
export function dragPacket(preview:DragPreview, origin:Point, pointer:Point, edges:DragConnection[]) {
  const {layer,minLeft,maxLeft,minTop,maxTop,routing} = preview
  if (!layer || edges.length > 4096 || (edges.length && !routing)) throw Error('Invalid drag configuration')
  const packet = new Uint8Array(52 + 28*edges.length)
  const view = new DataView(packet.buffer)
  view.setUint32(0,0x31474450,true)
  view.setUint32(4,edges.length,true)
  view.setUint32(8,routing?.vertical ? 1 : 0,true)
  const header = [routing?.span ?? 1, routing?.half ?? 0, origin.x, origin.y,
    minLeft,maxLeft,minTop,maxTop,pointer.x,pointer.y]
  header.forEach((v,i)=>view.setFloat32(12+i*4,v,true))
  edges.forEach(({from,to},i)=>{
    const offset = 52+i*28
    if ((from.layer===layer)===(to.layer===layer)) throw Error('Expected one moving endpoint')
    view.setFloat32(offset,from.x,true)
    view.setFloat32(offset+4,from.y,true)
    view.setFloat32(offset+8,to.x,true)
    view.setFloat32(offset+12,to.y,true)
    view.setInt32(offset+16,from.side==='r'?1:-1,true)
    view.setInt32(offset+20,to.side==='l'?1:-1,true)
    view.setUint32(offset+24,from.layer===layer?1:0,true)
  })
  return packet
}

export function dragOutput(tokens:number[], paths:number[]) {
  const bytes = new Uint8Array(8+96*paths.length)
  const view = new DataView(bytes.buffer)
  function read(offset:number) {
    const value = view.getFloat32(offset,true)
    if (!Number.isFinite(value)) throw Error('Invalid PDG1 output')
    return value
  }
  function route(token:number,i:number) {
    const offset = 8+96*i
    const detour = read(offset)
    if (detour!==0 && detour!==1) throw Error('Invalid PDG1 route')
    let cursor = offset+8
    function point() {
      const x = +read(cursor).toFixed(2), y = +read(cursor+4).toFixed(2)
      cursor += 8
      return x+' '+y
    }
    const cubic = ()=>' C'+point()+' '+point()+' '+point()
    let d = 'M'+point()+cubic()
    if (detour) d+=' L'+point()+cubic()
    return {token,d:d+' M'+point()+' L'+point()+' L'+point()}
  }
  return {
    bytes,
    patch():DragPatch { return {tokens,dx:read(0),dy:read(4),paths:paths.map(route)} }
  }
}
