import {install} from '@paper/runtime/boot'
import {createWebHost} from './index.ts'

const application = install(createWebHost, error => {
  const msg=String(error)
  const fail=(globalThis as {paperFail?:(message:string)=>void}).paperFail
  if(fail) fail(msg)
  else document.body.textContent = msg
})
window.addEventListener('pagehide', e => { if(!e.persisted) application.dispose() })
