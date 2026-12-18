import {install} from '@nuo/runtime/boot'
import {loadWasm} from '@nuo/core'
import {start} from 'lab:app'
import {font,family,painter} from './paint.js'
export {painter}

// A fixed-size, single-application host. Hit testing stays with the React
// tree so the direct route does not have to mirror even a list of targets.
export async function boot(options,send,makePainter=painter){
  const {mode,width,height}=options
  const ctx=options.text?null:(options.context??new OffscreenCanvas(1,1).getContext('2d'))
  const target=mode==='bitmap'?new OffscreenCanvas(1140,740):options.target
  const view=target?await makePainter(target,options):null
  const core=await loadWasm(Uint8Array.from(atob(options.core),c=>c.charCodeAt(0)).buffer)
  const counts={layouts:0,moves:0}
  function count(api,method,key){
    const fn=api[method]
    api[method]=(...args)=>{counts[key]++;return fn(...args)}
  }
  count(core,'layout','layouts')
  count(core.drag,'move','moves')
  let hit=[],active,card,edges,cards
  let seq=0,revision=0,disposed=false
  function report(error){send({type:'error',message:String(error)})}
  function submit(frame,patch){
    if(disposed)return
    if(frame){
      hit=frame.nodes.filter(w=>w.kind==='button'||w.kind==='drag')
      cards=hit.filter(w=>w.testId?.startsWith('card-')).length
      card=hit.find(w=>w.testId==='card-c')
      edges=frame.nodes.filter(w=>w.testId?.startsWith('edge-')).length
    }
    const tracking=patch?.tokens.includes(card.token)
    const stats={seq,revision:++revision,cards,edges,...counts,
      x:card.x+card.width/2+(tracking?patch.dx:0),y:card.y+card.height/2+(tracking?patch.dy:0),
      patch:!!patch,changed:patch?.paths.length||0}
    const capture=!!frame&&!!active?.testId?.startsWith('card-')
    if(mode==='commands'){
      send({type:'commands',stats,frame,patch,capture})
      return
    }
    const t=performance.now()
    stats.paint=view.draw(frame,patch,capture,capture?active.testId.slice(5):null)
    stats.draw=performance.now()-t
    stats.backend=view.backend
    if(mode==='bitmap'){
      const bitmap=target.transferToImageBitmap()
      send({type:'bitmap',stats,bitmap},[bitmap])
    }else send({type:'submitted',stats})
  }
  const app=install(()=>({
    core,viewport:()=>({width,height}),fontFamily:()=>family,textLocale:()=>'zh-CN',
    measure(w){
      if(options.text)return options.text.measure(w)
      ctx.font=font(w)
      return {width:Math.ceil(ctx.measureText(w.text).width),height:Math.ceil((w.fontSize||16)*1.3)}
    },
    now:Date.now,load:()=>'',save(){},scheduleBell(){},ring(){},report,
    render:frame=>submit(frame,null),patchDrag:patch=>submit(null,patch),
    present(){throw Error('Only Flowboard widgets are supported')},dispose(){}
  }),report)
  start(options.session)
  function pick(x,y){
    return hit.findLast(w=>!w.disabled&&x>=w.x&&x<w.x+w.width&&y>=w.y&&y<w.y+w.height)
  }
  return {
    undo(){
      const w=hit.find(n=>n.kind==='button'&&n.testId==='undo')
      if(w&&!w.disabled)app.send({kind:'button',token:w.token})
    },
    editAt(x,y){
      const w=pick(x,y)
      if(!w?.testId?.startsWith('card-')||typeof w.editText!=='string')return null
      return {id:w.testId.slice(5),value:w.editText,x:w.x,y:w.y,width:w.width,height:w.height}
    },
    rename(id,value){
      const w=hit.find(n=>n.testId==='card-'+id)
      if(!w||w.disabled||typeof w.editText!=='string'||typeof value!=='string')return
      app.send({kind:'input',token:w.token,value})
    },
    dispatch(e){
      seq=e.seq
      const {phase,x,y}=e
      if(phase==='down')active=pick(x,y)
      if(active?.kind==='drag')app.send({kind:'drag',token:active.token,phase,x,y})
      else if(active && phase==='up' && pick(x,y)?.token===active.token)
        app.send({kind:'button',token:active.token})
      if(phase==='up'||phase==='cancel')active=null
      if(phase==='move')send({type:'handled',seq})
    },
    dispose(){disposed=true;app.dispose();view?.dispose()}
  }
}

export function worker(){
  let host
  const send=(m,transfers)=>globalThis.postMessage(m,transfers||[])
  const error=e=>send({type:'error',message:String(e)})
  globalThis.onunhandledrejection=e=>error(e.reason)
  globalThis.onmessage=async({data})=>{
    try{
      if(data.type==='boot')host=await boot(data.options,send)
      else host.dispatch(data)
    }catch(e){error(e)}
  }
}
