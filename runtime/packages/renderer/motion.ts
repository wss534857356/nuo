import type {Animation, Curve, NuoStyle, Spring} from '@nuo/components'
import type {MotionPlan} from '@nuo/protocol'
export type {MotionPlan} from '@nuo/protocol'
import type {Host, HostFrame, MotionPatch} from '@nuo/protocol/host'

type Value = {value:number; velocity:number}
type Track = Value & {target:number; start:number; spec?:Animation}
const atRest = (value:number):Track => ({value,target:value,velocity:0,start:0})
function checkedAnimation(spec?:Animation):Animation | undefined {
  if (spec === undefined) return
  const range=(n:number,min:number,max:number)=>Number.isFinite(n) && n>=min && n<=max
  if (spec?.kind==='timing' && range(spec.duration,0,60000) && Array.isArray(spec.easing) &&
      spec.easing.length===4 && Array.from(spec.easing).every((n,i)=>range(n,i%2?-10:0,i%2?10:1)))
    return {kind:'timing',duration:spec.duration,
      easing:[spec.easing[0],spec.easing[1],spec.easing[2],spec.easing[3]]}
  if (spec?.kind==='spring' && range(spec.mass,.01,100) && range(spec.dampingRatio,.01,10) &&
      range(spec.stiffness,1,100000))
    return {kind:'spring',mass:spec.mass,dampingRatio:spec.dampingRatio,stiffness:spec.stiffness}
  throw Error('Invalid motion parameters')
}

// Invert x(t) before evaluating y(t), including curves with flat endpoints.
function bezier([x1,y1,x2,y2]:Curve,fraction:number) {
  const point=(a:number,b:number,t:number)=>3*t*(1-t)*(a*(1-t)+b*t)+t*t*t
  const slope=(a:number,b:number,t:number)=>3*(a*(1-t)*(1-t)+2*(b-a)*(1-t)*t+(1-b)*t*t)
  let lo=0, hi=1
  for(let i=0;i<22;i++){
    const t=(lo+hi)/2
    if(point(x1,x2,t)<fraction) lo=t
    else hi=t
  }
  const t=(lo+hi)/2
  const dx=slope(x1,x2,t)
  return {value:point(y1,y2,t),velocity:dx>1e-6?slope(y1,y2,t)/dx:0}
}

// Solve from the start state at elapsed time. Results are independent of
// refresh rate, background stalls and the number of intermediate callbacks.
function solveSpring(spec:Spring,d:number,v:number,t:number):Value {
  const w=Math.sqrt(spec.stiffness/spec.mass), a=spec.dampingRatio*w
  if(Math.abs(spec.dampingRatio-1)<1e-5){
    const k=v+w*d, e=Math.exp(-w*t)
    return {value:(d+k*t)*e,velocity:(v-w*k*t)*e}
  }
  if(a<w){
    const b=Math.sqrt(w*w-a*a), k=(v+a*d)/b, e=Math.exp(-a*t)
    const c=Math.cos(b*t), s=Math.sin(b*t)
    const value=(d*c+k*s)*e
    return {value,velocity:b*(k*c-d*s)*e-a*value}
  }
  const b=Math.sqrt(a*a-w*w), slow=-a+b, fast=-a-b
  const k=(v-fast*d)/(slow-fast)
  const u=k*Math.exp(slow*t), z=(d-k)*Math.exp(fast*t)
  return {value:u+z,velocity:slow*u+fast*z}
}

function sample(track:Track,now:number):Track {
  const {spec,start,target}=track
  if(!spec) return track
  const dt=now-start
  if(dt<=0) return track
  if(spec.kind==='timing') {
    if(dt>=spec.duration) return atRest(target)
    const p=bezier(spec.easing,dt/spec.duration), span=target-track.value
    return {...track,value:track.value+span*p.value,velocity:span*p.velocity*1000/spec.duration}
  }
  const point=solveSpring(spec,track.value-target,track.velocity,dt/1000)
  if(dt>=30000 || Math.abs(point.value)<.0005 && Math.abs(point.velocity)<.005) return atRest(target)
  return {...track,value:target+point.value,velocity:point.velocity}
}
function retarget(old:Track|undefined,target:number,spec:Animation|undefined,now:number) {
  if(!old || !spec || spec.kind==='timing' && !spec.duration) return atRest(target)
  if(old.target===target) return old
  const from=sample(old,now)
  return {target,spec,start:now,value:from.value,velocity:spec.kind==='spring'?from.velocity:0}
}

export function motionPlan(p:NuoStyle,token:number,members:number[]):MotionPlan {
  const {translateX:x=0,translateY:y=0,opacity=1,motion,transition}=p
  const xSpec=motion?.translateX ?? transition?.transform
  const ySpec=motion?.translateY ?? transition?.transform
  const fade=motion?.opacity ?? transition?.opacity
  if(![x,y,opacity].every(Number.isFinite) || Math.abs(x)>1e6 || Math.abs(y)>1e6 ||
     opacity<0 || opacity>1) throw Error('Invalid motion target')
  return {token,members,x,y,opacity,xSpec:checkedAnimation(xSpec),ySpec:checkedAnimation(ySpec),
    fade:checkedAnimation(fade)}
}

type Group = {members:number[]; x:Track; y:Track; opacity:Track; fades:boolean}
export function createMotion(host:Pick<Host,'render'|'motion'|'delegateMotion'>) {
  const clock=host.motion
  let groups=new Map<number,Group>()
  let scheduled=false, disposed=false
  function collect(now:number,reduced:boolean) {
    const patches=new Map<number,MotionPatch>()
    let running=false
    function read(t:Track){
      const state=reduced ? atRest(t.target) : sample(t,now)
      if(state.spec) running=true
      return state.value
    }
    for(const [token,g] of groups){
      const dx=read(g.x),dy=read(g.y),opacity=read(g.opacity)
      for(const id of g.members) {
        let patch=patches.get(id)
        if(!patch) patches.set(id,patch={token:id,dx:0,dy:0})
        patch.dx+=dx
        patch.dy+=dy
        if(id===token && g.fades) patch.opacity=Math.max(0,Math.min(1,opacity))
      }
    }
    return {patches,running}
  }
  function refresh() {
    if(!clock || disposed) return
    scheduled=false
    const reduced=clock.reduced()
    const {patches,running}=collect(clock.now(),reduced)
    if(patches.size) clock.patch([...patches.values()])
    if(running) {
      scheduled=true
      clock.request(refresh)
    } else {
      for(const g of groups.values()) {
        g.x=atRest(g.x.target)
        g.y=atRest(g.y.target)
        g.opacity=atRest(g.opacity.target)
      }
    }
  }
  return {
    commit(frame:HostFrame,plans:readonly MotionPlan[]) {
      // Keep the clock beside the display. The Worker transfers targets once,
      // never a stream of per-frame patches for a DOM animation.
      if(host.delegateMotion) {
        host.render(plans.length ? {...frame,motion:plans} : frame)
        return
      }
      if(!plans.length) {
        host.render(frame)
        if(scheduled) clock?.cancel()
        groups.clear()
        scheduled=false
        return
      }
      const now=clock?.now()??0
      const next=new Map<number,Group>()
      for(const p of plans) {
        const old=groups.get(p.token)
        next.set(p.token,{
          members:p.members, fades:!!p.fade,
          x:retarget(old?.x,p.x,p.xSpec,now),
          y:retarget(old?.y,p.y,p.ySpec,now),
          opacity:retarget(old?.opacity,p.opacity,p.fade,now),
        })
      }
      if(!clock) {
        groups=next
        const {patches}=collect(now,true)
        host.render({...frame,nodes:frame.nodes.map(n=>{
          const patch=patches.get(n.token)
          return patch ? {...n,x:n.x+patch.dx,y:n.y+patch.dy} : n
        })})
        return
      }
      host.render(frame)
      if(scheduled) clock.cancel()
      groups=next
      refresh()
    },
    dispose() {
      disposed=true
      if(scheduled) clock?.cancel()
      groups.clear()
    }
  }
}
