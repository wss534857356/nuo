import {spawn} from 'node:child_process'
import {mkdir,readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {parseArgs} from 'node:util'
import {core,logo,inputs} from 'lab:app'
import {boot} from '../direct/host.js'
import {visibleNodes} from '../direct/paint.js'
import {createBoardText,sceneAssets} from './board-text.js'

function assets(write,text){
  return sceneAssets(text,logo,
    (id,p)=>write({type:'asset',id,width:p.width,height:p.height,rgba:Array.from(p.data)}),
    ()=>write({type:'clearAssets'}))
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
  const {values:{all,full,verify,measure}}=parseArgs({options:{
    all:{type:'boolean'},full:{type:'boolean'},verify:{type:'string'},measure:{type:'boolean'}
  }})
  if(verify==='')throw Error('--verify requires a directory')
  if(measure&&!verify)throw Error('--measure requires a hidden --verify window')
  const width=all?4160:1140,height=all?1760:740
  const text=createBoardText(require('./glyphs.cjs'),await readFile(resolve(__dirname,'glyphs.wasm')),
    await readFile(resolve(__dirname,'Board.ttf')))
  const args=[...(all?['--all']:[]),...(full?['--full']:[])]
  if(verify){
    await mkdir(verify,{recursive:true})
    args.push('--verify',resolve(verify))
  }
  const child=spawn(resolve(__dirname,'nuo-flowboard.exe'),args,{stdio:['pipe','pipe','inherit'],windowsHide:!!verify})
  const trace=msg=>{if(!verify&&process.env.NUO_FLOWBOARD_TRACE==='1')console.log(JSON.stringify(msg))}
  trace({type:'window',pid:child.pid})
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
      frame:frame?JSON.stringify({nodes:bind.map(visibleNodes(frame,width,height))}):'',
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
      }else if(item.type==='edit'){
        const card=host.editAt(item.x,item.y)
        if(card)write({type:'openEditor',...card})
      }else if(item.type==='rename')host.rename(item.id,item.value)
      else host.dispatch({...item,seq:++seq})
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
      if(['edit','rename','cancelEdit'].includes(msg.type))trace(msg)
      if(msg.type==='ready'&&!host){
        console.log(JSON.stringify({...msg,inputs,width,height,incremental:!full}))
        bind=assets(write,text)
        host=await boot({core,text,mode:'commands',width,height},receive)
      }else if(msg.type==='cancelEdit')continue
      else if(['pointer','edit','rename'].includes(msg.type)&&host&&!verify){
        // Keep the newest absolute position, never coalesce across a
        // down/up/cancel boundary or let a slow GPU accumulate old moves.
        if(msg.phase==='move'&&queue.at(-1)?.phase==='move')queue.pop()
        if(queue.length>=64)throw Error('Pointer queue overflow')
        queue.push(msg)
      }else if(msg.type==='present'&&pending&&msg.seq===pending.revision){
        watch()
        if(measure&&!latest){
          // Hold the actual first frame without allocating a staging buffer
          // for capture. The parent resumes us after sampling both processes.
          console.log(JSON.stringify({type:'measure',pid:child.pid,cards:pending.cards,paint:msg.stats}))
          watch('memory sampler')
          const input=createInterface({input:process.stdin})
          await input[Symbol.asyncIterator]().next()
          input.close()
          watch()
        }else if(verify&&!latest)queue.push(...exercise(pending,width))
        latest={...pending,paint:msg.stats}
        trace({type:'commit',...latest})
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
    text.dispose()
    if(child.exitCode===null&&child.signalCode===null)child.kill()
  }
}

main().catch(error=>{console.error(error);process.exitCode=1})
