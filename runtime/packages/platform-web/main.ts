import {install} from '@nuo/runtime/boot'
import {createWebHost} from './index.ts'

const application = install(createWebHost, error => {
  const msg=String(error)
  const fail=(globalThis as {nuoFail?:(message:string)=>void}).nuoFail
  if(fail) fail(msg)
  else document.body.textContent = msg
})
window.addEventListener('pagehide', e => { if(!e.persisted) application.dispose() })
