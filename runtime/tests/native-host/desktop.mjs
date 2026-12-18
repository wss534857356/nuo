// WPF verification uses real focus, keyboard shortcuts and UI Automation.
// Moving a window off screen alone does not isolate it from physical input.
import {randomUUID} from 'node:crypto'
import {dirname} from 'node:path'
import koffi from 'koffi'

const user=koffi.load('user32.dll'), kernel=koffi.load('kernel32.dll')
const start=koffi.struct('NuoStartupInfo',{
  size:'uint32_t',reserved:'void *',desktop:'str16',title:'str16',coords:koffi.array('uint32_t',7),
  flags:'uint32_t',show:'uint16_t',cbReserved:'uint16_t',more:'void *',input:'void *',output:'void *',error:'void *'
})
koffi.struct('NuoProcessInfo',{process:'void *',thread:'void *',pid:'uint32_t',tid:'uint32_t'})
const create=user.func('void* __stdcall CreateDesktopW(str16,void*,void*,uint32_t,uint32_t,void*)')
const finish=user.func('int __stdcall CloseDesktop(void*)')
const launch=kernel.func('int __stdcall CreateProcessW(str16,void*,void*,void*,int,uint32_t,void*,str16,NuoStartupInfo*,_Out_ NuoProcessInfo*)')
const wait=kernel.func('uint32_t __stdcall WaitForSingleObject(void*,uint32_t)')
const exitCode=kernel.func('int __stdcall GetExitCodeProcess(void*,void*)')
const terminate=kernel.func('int __stdcall TerminateProcess(void*,uint32_t)')
const close=kernel.func('int __stdcall CloseHandle(void*)')
const lastError=kernel.func('uint32_t __stdcall GetLastError()')
function check(ok,op){
  if(!ok)throw Error(op+' failed (Win32 '+lastError()+')')
}

export function runVerification(exe,scratch,plan){
  const desktop='nuo-test-'+randomUUID()
  const child={}
  // These are absolute file paths without trailing separators. CreateProcess
  // receives the executable directly and does not pass through a shell.
  const args=Buffer.from('"'+exe+'" --verify "'+scratch+'" "'+plan+'"\0','utf16le')
  const handle=create(desktop,null,null,0,0xc7,null)
  check(handle,'CreateDesktopW')
  try{
    const info={size:koffi.sizeof(start),desktop}
    check(launch(exe,args,null,null,0,0x08000000,null,dirname(exe),info,child),'CreateProcessW')
    const status=wait(child.process,90000)
    if(status===258){
      check(terminate(child.process,1),'Stop timed out test host')
      wait(child.process,5000)
      throw Error('WPF verification timed out')
    }
    check(status===0,'WaitForSingleObject')
    const result=Buffer.alloc(4)
    check(exitCode(child.process,result),'GetExitCodeProcess')
    return result.readUInt32LE()
  }finally{
    if(child.thread)close(child.thread)
    if(child.process)close(child.process)
    finish(handle)
  }
}
