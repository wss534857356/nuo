import {spawn} from 'node:child_process'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {parseArgs} from 'node:util'
import {createCanvas,loadImage} from '@napi-rs/canvas'
import {core,logo,inputs} from 'lab:app'
import {boot} from '../direct/host.js'
import {font,labelPixels,visibleNodes} from '../direct/paint.js'

// labelPixels uses only an OffscreenCanvas 2D context. The board itself is
// painted by wgpu, never rendered by Node and uploaded as a frame.
globalThis.OffscreenCanvas??=class {
  constructor(width,height){return createCanvas(width,height)}
}

async function assets(write){
  const image=await loadImage(Buffer.from(logo,'base64'))
  const ctx=createCanvas(image.width,image.height).getContext('2d')
  ctx.drawImage(image,0,0)
  const cache=new Map()
  return w=>{
    if(!w.text&&w.kind!=='image')return w
    const key=w.text?[font(w),w.color,w.text].join('|'):'logo'
    if(!cache.has(key)){
      const pixels=w.text?labelPixels(w):ctx.getImageData(0,0,image.width,image.height)
      const id=cache.size+1
      write({type:'asset',id,width:pixels.width,height:pixels.height,rgba:Array.from(pixels.data)})
      cache.set(key,id)
    }
    return {...w,asset:cache.get(key)}
  }
}

// Synthetic input enters the same dispatch queue as winit pointer events.
// A string is a readback barrier: wait for present, then for captured.
function exercise({x,y},width){
  const drag=(phase,dx=0,dy=0)=>({phase,x:x+dx,y:y+dy})
  const undo=()=>['down','up'].map(phase=>({phase,x:width-177,y:37}))
  return [
    'first',drag('down'),'pressed',
    drag('move',-100,-45),'reverse',drag('move',145,30),'dragged',
    drag('up',145,30),'released',...undo(),'undo',
    drag('down'),drag('move',38,25),drag('cancel',38,25),'cancel',
    ...(width===1140?[drag('down',112),drag('move',360,224),drag('up',360,224),'link',...undo(),'unlinked']:[])
  ]
}

async function main(){
  const {values:{all,full,verify}}=parseArgs({options:{
    all:{type:'boolean'},full:{type:'boolean'},verify:{type:'string'}
  }})
  if(verify==='')throw Error('--verify requires a directory')
  const width=all?4160:1140,height=all?1760:740
  const args=[...(all?['--all']:[]),...(full?['--full']:[])]
  if(verify){
    await mkdir(verify,{recursive:true})
    args.push('--verify',resolve(verify))
  }
  const child=spawn(resolve(__dirname,'nuo-flowboard.exe'),args,{stdio:['pipe','pipe','inherit'],windowsHide:!!verify})
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity})
  const closed=new Promise(done=>child.once('close',(code,signal)=>done({code,signal})))
  const queue=[]
  let host,bind,pending,capture,latest,closing,error,timeout,seq=0
  function fail(reason){
    error??=reason
    child.kill()
  }
  child.on('error',fail)
  child.stdin.on('error',fail)
  function watch(step){
    clearTimeout(timeout)
    if(step)timeout=setTimeout(()=>fail(Error('Timed out waiting for '+step)),30000)
  }
  function write(data){
    child.stdin.write(JSON.stringify(data)+'\n')
  }
  function receive(message){
    if(message.type==='error')return fail(Error(message.message))
    if(message.type!=='commands')return
    const {frame,patch,stats}=message
    if(pending||capture)return fail(Error('Unexpected overlapping board submissions'))
    pending=stats
    watch('present '+stats.revision)
    write({type:'draw',seq:stats.revision,
      frame:frame?JSON.stringify({nodes:visibleNodes(frame,width,height).map(bind)}):'',
      patch:patch?JSON.stringify(patch):''})
  }
  function pump(){
    // Button downs and background clicks need no draw. An actual commit
    // or PDG1 patch always waits for its own native presentation ack.
    while(latest&&!pending&&!capture&&queue.length){
      const item=queue.shift()
      if(typeof item==='string'){
        capture=item
        watch('capture '+item)
        write({type:'capture',name:item})
      }else host.dispatch({...item,seq:++seq})
    }
    if(verify&&latest&&!pending&&!capture&&!queue.length){
      closing=true
      watch('exit')
      child.stdin.end('{"type":"close"}\n')
    }
  }
  try{
    watch('ready')
    for await(const line of lines){
      const msg=JSON.parse(line)
      if(msg.type==='ready'&&!host){
        console.log(JSON.stringify({...msg,inputs,width,height,incremental:!full}))
        bind=await assets(write)
        const context=createCanvas(1,1).getContext('2d')
        host=await boot({core,context,mode:'commands',width,height},receive)
      }else if(msg.type==='pointer'&&host&&!verify){
        // Keep the newest absolute position, never coalesce across a
        // down/up/cancel boundary or let a slow GPU accumulate old moves.
        if(msg.phase==='move'&&queue.at(-1)?.phase==='move')queue.pop()
        if(queue.length>=64)throw Error('Pointer queue overflow')
        queue.push(msg)
      }else if(msg.type==='present'&&pending&&msg.seq===pending.revision){
        watch()
        if(verify&&!latest)queue.push(...exercise(pending,width))
        latest={...pending,paint:msg.stats}
        pending=null
      }else if(msg.type==='captured'&&capture&&msg.name===capture){
        watch()
        console.log(JSON.stringify({...msg,stats:latest}))
        capture=null
      }else throw Error('Unexpected native response: '+line)
      pump()
    }
    const {code,signal}=await closed
    if(error)throw error
    if(code!==0)throw Error('Native Flowboard exited with '+(signal??code))
    if(!host)throw Error('Native window did not send ready')
    if(verify&&!closing)throw Error('Native window closed before verification completed')
  }finally{
    watch()
    host?.dispose()
    if(child.exitCode===null&&child.signalCode===null)child.kill()
  }
}

main().catch(error=>{console.error(error);process.exitCode=1})
