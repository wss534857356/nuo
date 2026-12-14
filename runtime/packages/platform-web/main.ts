import {install} from '@nuo/runtime/boot'
import {createWebHost} from './index.ts'
import {startWorker} from './worker-client.ts'
import {installWorker} from './worker.ts'

function failed(error:unknown){
  const msg=String(error)
  const fail=(globalThis as {nuoFail?:(message:string)=>void}).nuoFail
  if(fail) fail(msg)
  else document.body.textContent = msg
}

function startDocument(){
  // Existing embedded hosts can still supply their own app.js after host.js.
  const entry=document.currentScript as HTMLScriptElement|null
  const automatic=entry?.hasAttribute('data-nuo-entry')
  let disposeMain:(()=>void)|undefined
  function main(reason?:string){
    if(reason)document.getElementById('app')!.dataset.workerFallback=reason
    disposeMain=install(createWebHost,failed).dispose
    if(!automatic)return
    const source=document.querySelector('script[data-module="app.js"]')
    const app=document.createElement('script')
    if(source)app.textContent=source.textContent
    else app.src='app.js'
    document.body.append(app)
  }
  let disposeWorker:(()=>void)|undefined
  const mode=new URLSearchParams(location.search).get('render')??entry?.dataset.nuoEntry
  if(automatic && entry && mode==='worker')disposeWorker=startWorker(entry,main,failed)
  else main()
  window.addEventListener('pagehide',event=>{
    if(!event.persisted){disposeWorker?.();disposeMain?.()}
  })
}

if(typeof document==='undefined')installWorker()
else startDocument()
