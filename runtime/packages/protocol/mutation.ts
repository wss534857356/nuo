import { ChannelError, Rejection, decodeFrame, encodeFrame, type Mutation, type Replace, type WireRect } from './codec.ts'

export const SCENE_MUTATIONS = 8

function equal(a:WireRect,b:WireRect) {
  return a.x===b.x && a.y===b.y && a.width===b.width && a.height===b.height &&
    a.flags===b.flags && a.fill===b.fill
}

// Mark the longest subsequence of unchanged records still in paint order.
// Insertion or deletion at the front does not turn all later IDs into puts.
function keepInOrder(order:number[]) {
  let last=-1, sorted=true
  for (const i of order) if (i>=0) {
    if (i<last) {sorted=false;break}
    last=i
  }
  if (sorted) return
  const tails:number[]=[], previous=new Int32Array(order.length)
  for(let i=0;i<order.length;i++){
    if(order[i]<0) continue
    let lo=0,hi=tails.length
    while(lo<hi) {
      const mid=(lo+hi)>>>1
      if(order[tails[mid]]<order[i]) lo=mid+1
      else hi=mid
    }
    previous[i]=lo?tails[lo-1]:-1
    tails[lo]=i
  }
  order.fill(-1)
  for(let i=tails[tails.length-1];i>=0;i=previous[i]) order[i]=0
}

// Both snapshots are validated at capture. Use the last Activated as base,
// even if the renderer coalesced several newer commits while preparing it.
export function sceneDelta(base:Replace, next:Replace):Mutation|null {
  if(base.session!==next.session || base.view!==next.view || base.revision>=next.revision ||
     base.viewBox.some((v,i)=>v!==next.viewBox[i])) return null
  const positions=new Map<number,number>()
  for(let i=0;i<base.rects.length;i++) positions.set(base.rects[i].id,i)
  const order=next.rects.map(rect=>{
    const i=positions.get(rect.id)
    if(i===undefined) return -1
    positions.delete(rect.id)
    return equal(base.rects[i],rect)?i:-1
  })
  keepInOrder(order)
  const removed=Array.from(positions.keys())
  const puts:{index:number;rect:WireRect}[]=[]
  for(let i=0;i<order.length;i++) if(order[i]<0) puts.push({index:i,rect:next.rects[i]})
  if(40+removed.length*4+puts.length*32 >= 44+28*order.length) return null
  return {kind:6,session:next.session,view:next.view,revision:next.revision,
    baseRevision:base.revision,finalCount:order.length,removed,puts}
}

export function encodeSceneFrame(base:Replace|null,next:Replace) {
  return encodeFrame(base && sceneDelta(base,next) || next)
}

// Apply to a new candidate. Reuse object identity for untouched shapes so a
// presenter can isolate dirty pixels and abandon the candidate on draw failure.
export function applySceneFrame(base:Replace|null,bytes:Uint8Array):Replace {
  const frame=decodeFrame(bytes)
  if(frame.kind===1) return frame
  if(frame.kind!==6) throw new ChannelError('Expected a scene frame')
  const {session,view,revision,baseRevision,finalCount,removed,puts}=frame
  if(!base || base.session!==session || base.view!==view || base.revision!==baseRevision)
    throw new Rejection(2,'missing active mutation base')
  const active={kind:1 as const,session,view,revision,viewBox:base.viewBox}
  if(!removed.length && finalCount===base.rects.length && puts.every(p=>base.rects[p.index].id===p.rect.id)){
    if(!puts.length) return {...active,rects:base.rects}
    const rects=base.rects.slice()
    for(const {index,rect} of puts) rects[index]=rect
    return {...active,rects}
  }
  const deletions=new Set(removed)
  const written=new Set(puts.map(p=>p.rect.id))
  const rects=new Array<WireRect>(finalCount)
  for(const {index,rect} of puts) rects[index]=rect
  let cursor=0, count=puts.length
  for(const rect of base.rects){
    if(deletions.delete(rect.id) || written.has(rect.id)) continue
    while(rects[cursor]) cursor++
    if(cursor>=finalCount) throw new Rejection(1,'too many retained rectangles')
    rects[cursor++]=rect
    count++
  }
  if(deletions.size || count!==finalCount) throw new Rejection(1,'invalid removal or final count')
  return {...active,rects}
}
