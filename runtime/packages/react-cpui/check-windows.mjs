// Real Winit window on a separate, noninteractive Win32 desktop. No desktop
// switch, global mouse/keyboard input or screen capture of the user's desktop.
import {strict as assert} from 'node:assert'
import {execFile,spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs'
import {dirname,resolve,join} from 'node:path'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {crc32,deflateSync} from 'node:zlib'
import koffi from 'koffi'

assert.ok(process.platform==='win32' && process.arch==='x64','Requires Windows x64')
const self=fileURLToPath(import.meta.url)
const runtime=resolve(dirname(self),'../..')
const dist=join(runtime,'dist/react-cpui')
const entry=join(dist,'windows.cjs'), binary=join(dist,'react-cpui.exe')
const output=join(runtime,'build/react-cpui/windows')
const title='React CPUI · Focus planner'
const user=koffi.load('user32.dll'), gdi=koffi.load('gdi32.dll'), kernel=koffi.load('kernel32.dll')
const close=kernel.func('int __stdcall CloseHandle(void*)')
const wait=kernel.func('uint32_t __stdcall WaitForSingleObject(void*, uint32_t)')
const lastError=kernel.func('uint32_t __stdcall GetLastError()')
const exitCode=kernel.func('int __stdcall GetExitCodeProcess(void*,void*)')
function check(ok,operation) {
  if (!ok) throw Error(operation+' failed (Win32 '+lastError()+')')
}
function code(handle) {
  const buf=Buffer.alloc(4)
  check(exitCode(handle,buf),'GetExitCodeProcess')
  return buf.readUInt32LE(0)
}

// Spawn the probe itself with lpDesktop so that both Node and the Rust child
// inherit the private desktop. Only the test probe can see the target HWND.
function isolated() {
  const name='cpui-'+randomUUID()
  const create=user.func('void* __stdcall CreateDesktopW(str16,void*,void*,uint32_t,uint32_t,void*)')
  const finish=user.func('int __stdcall CloseDesktop(void*)')
  const Start=koffi.struct('Start',{
    size:'uint32_t',reserved:'void *',desktop:'str16',title:'str16',coords:koffi.array('uint32_t',7),
    flags:'uint32_t',show:'uint16_t',cbReserved:'uint16_t',more:'void *',input:'void *',output:'void *',error:'void *'
  })
  koffi.struct('ProcessInfo',{process:'void *',thread:'void *',pid:'uint32_t',tid:'uint32_t'})
  const launch=kernel.func('int __stdcall CreateProcessW(str16,void*,void*,void*,int,uint32_t,void*,str16,Start*,_Out_ ProcessInfo*)')
  const desktop=create(name,null,null,0,0xc7,null)
  check(desktop,'CreateDesktopW')
  const child={}
  try{
    const args=Buffer.from('"'+process.execPath+'" "'+self+'" --isolated '+name+'\0','utf16le')
    const si={size:koffi.sizeof(Start),desktop:name,flags:1,show:0}
    check(launch(process.execPath,args,null,null,0,0x08000000,null,runtime,si,child),'CreateProcessW')
    assert.equal(wait(child.process,60000),0,'Windows probe did not exit within 60s')
    const result=JSON.parse(readFileSync(join(output,'verification.json'),'utf8'))
    assert.equal(result.desktop,name,'No report from current run')
    if(code(child.process)!==0)throw Error(result.error||'Windows test failed')
    console.log(JSON.stringify(result,null,2))
  }finally{
    if(child.thread)close(child.thread)
    if(child.process)close(child.process)
    finish(desktop)
  }
}

const find=user.func('void* __stdcall FindWindowW(void*,str16)')
const owner=user.func('uint32_t __stdcall GetWindowThreadProcessId(void*,void*)')
const client=user.func('int __stdcall GetClientRect(void*,void*)')
const post=user.func('int __stdcall PostMessageW(void*,uint32_t,uintptr_t,intptr_t)')
const openProcess=kernel.func('void* __stdcall OpenProcess(uint32_t,int,uint32_t)')
const imageName=kernel.func('int __stdcall QueryFullProcessImageNameW(void*,uint32_t,void*,void*)')
function pidOf(hwnd) {
  if (!hwnd) return 0
  const buf=Buffer.alloc(4)
  return owner(hwnd,buf)?buf.readUInt32LE(0):0
}
function utf16(buf){return buf.toString('utf16le').split('\0')[0]}
function confirmDesktop(name) {
  const tid=kernel.func('uint32_t __stdcall GetCurrentThreadId()')()
  const desk=user.func('void* __stdcall GetThreadDesktop(uint32_t)')(tid)
  const buf=Buffer.alloc(512)
  check(user.func('int __stdcall GetUserObjectInformationW(void*,int,void*,uint32_t,void*)')(desk,2,buf,buf.length,null),'GetUserObjectInformationW')
  assert.match(name,/^cpui-[a-f0-9-]{36}$/)
  assert.equal(utf16(buf),name,'Refusing to run on the interactive desktop')
}
function png(w,h,data) {
  function chunk(type,payload) {
    const head=Buffer.alloc(8), end=Buffer.alloc(4)
    head.writeUInt32BE(payload.length); head.write(type,4)
    end.writeUInt32BE(crc32(payload,crc32(head.subarray(4))))
    return Buffer.concat([head,payload,end])
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(w,0);header.writeUInt32BE(h,4);header[8]=8;header[9]=2
  const lines=Buffer.alloc((w*3+1)*h)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const i=(y*w+x)*4, j=(y*w+x)*3+y+1
    lines[j]=data[i+2];lines[j+1]=data[i+1];lines[j+2]=data[i]
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(lines)),chunk('IEND',Buffer.alloc(0))])
}

const getDC=user.func('void* __stdcall GetDC(void*)')
const releaseDC=user.func('int __stdcall ReleaseDC(void*,void*)')
const createDC=gdi.func('void* __stdcall CreateCompatibleDC(void*)')
const deleteDC=gdi.func('int __stdcall DeleteDC(void*)')
const createBitmap=gdi.func('void* __stdcall CreateCompatibleBitmap(void*,int,int)')
const select=gdi.func('void* __stdcall SelectObject(void*,void*)')
const deleteObject=gdi.func('int __stdcall DeleteObject(void*)')
const print=user.func('int __stdcall PrintWindow(void*,void*,uint32_t)')
const blit=gdi.func('int __stdcall BitBlt(void*,int,int,int,int,void*,int,int,uint32_t)')
const getPixels=gdi.func('int __stdcall GetDIBits(void*,void*,uint32_t,uint32_t,void*,void*,uint32_t)')
function snapshot(hwnd,w,h,method) {
  const src=getDC(hwnd)
  check(src,'GetDC')
  let dest,bitmap,original
  try {
    dest=createDC(src);check(dest,'CreateCompatibleDC')
    bitmap=createBitmap(src,w,h);check(bitmap,'CreateCompatibleBitmap')
    original=select(dest,bitmap);check(original,'SelectObject')
    const ok=method==='PrintWindow'?print(hwnd,dest,3):blit(dest,0,0,w,h,src,0,0,0x00cc0020)
    if(!ok)throw Error(method+' failed with '+lastError())
    select(dest,original);original=null
    const info=Buffer.alloc(44), pixels=Buffer.alloc(4*w*h)
    info.writeUInt32LE(40);info.writeInt32LE(w,4);info.writeInt32LE(-h,8)
    info.writeUInt16LE(1,12);info.writeUInt16LE(32,14)
    check(getPixels(dest,bitmap,0,h,pixels,info,0)===h,'GetDIBits')
    let card=0,longBreak=0
    for(let i=0;i<pixels.length;i+=4) {
      const b=pixels[i], g=pixels[i+1], r=pixels[i+2]
      if(Math.abs(r-19)+Math.abs(g-75)+Math.abs(b-65)<8)card++
      // Count purple timeline pixels only. The legend is always purple.
      if(i<4*w*h*.47 && Math.abs(r-196)+Math.abs(g-183)+Math.abs(b-255)<8)longBreak++
    }
    return {pixels,method,card,longBreak}
  } finally {
    if(original) select(dest,original)
    if(bitmap) deleteObject(bitmap)
    if(dest) deleteDC(dest)
    releaseDC(hwnd,src)
  }
}

const flat=nodes=>nodes.flatMap(node=>[node,...flat(node.children)])
function includes(commit,text) {
  return flat(commit.nodes).some(n=>n.kind==='Text'&&n.props.text===text)
}
// Invoke native AccessKit buttons within this verified HWND only. A private
// desktop cannot host a hardware cursor, and sending button messages directly
// can synthesize a spurious CursorLeft before Winit renders the next frame.
async function invoke(hwnd,pid,name) {
  const code=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$root=[System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]([Int64]::Parse($env:CPUI_TEST_HWND)))
if (!$root -or $root.Current.ProcessId -ne [int]$env:CPUI_TEST_PID) { throw 'Foreign window' }
$all=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
$matches=@($all | Where-Object { $_.Current.Name -eq $env:CPUI_TEST_BUTTON -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button })
if ($matches.Count -ne 1) { throw ('Unexpected buttons on the target window: ' + (($all | ForEach-Object { $_.Current.Name }) -join ', ')) }
$button=$matches[0]
if ($button.Current.ProcessId -ne [int]$env:CPUI_TEST_PID) { throw 'Foreign control' }
$button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
`
  const ps=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
  await promisify(execFile)(ps,['-WindowStyle','Hidden','-NoProfile','-NonInteractive',
    '-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],{
    env:{...process.env,CPUI_TEST_HWND:String(hwnd),CPUI_TEST_PID:String(pid),CPUI_TEST_BUTTON:name},
    windowsHide:true,timeout:7000,
  }).catch(e=>{throw Error(e.stderr || e.message)})
}
async function planner(report) {
  const child=spawn(process.execPath,[entry],{
    cwd:dist,windowsHide:true,stdio:['ignore','pipe','pipe'],
    env:{...process.env,REACT_CPUI_TRACE:'1'}
  })
  report.nodePid=child.pid
  let hwnd,native,problem,stderr='',done=false
  const messages=[]
  const lines=createInterface({input:child.stdout})
  lines.on('line',line=>{
    try {messages.push(JSON.parse(line))}catch{problem=Error('Invalid IPC trace: '+line.slice(0,200))}
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-4096)})
  child.on('error',e=>{problem=e})
  child.on('close',(code,signal)=>{done=true;report.nodeExit={code,signal}})
  async function until(get,what,timeout=6000) {
    const end=Date.now()+timeout
    do{
      if(problem)throw problem
      const value=get()
      if(value)return value
      if(done)break
      await delay(45)
    }while(Date.now()<end)
    throw Error('Waiting for '+what+' failed. '+stderr)
  }
  function owned() {
    return !!(native && hwnd && !done && wait(native,0)===258 && pidOf(hwnd)===report.pid)
  }
  function send(msg,w=0,l=0) {
    assert.ok(owned(),'Target window no longer belongs to this run')
    check(post(hwnd,msg,w,l),'PostMessageW')
  }
  try{
    const announced=await until(()=>messages.find(m=>m.type==='window'),'window trace',10000)
    report.pid=announced.pid
    assert.ok(Number.isInteger(report.pid)&&report.pid>0)
    native=openProcess(0x101000,0,report.pid)
    check(native,'OpenProcess')
    const size=Buffer.alloc(4),path=Buffer.alloc(65536)
    size.writeUInt32LE(path.length/2)
    check(imageName(native,0,path,size),'QueryFullProcessImageNameW')
    assert.equal(realpathSync(utf16(path)).toLowerCase(),realpathSync(binary).toLowerCase())
    hwnd=await until(()=>{
      const h=find(null,title)
      return pidOf(h)===report.pid && h
    },'private CPUI HWND',10000)
    assert.ok(owned())
    const visible=user.func('int __stdcall IsWindowVisible(void*)')
    await until(()=>owned() && visible(hwnd),'visible CPUI window')
    const box=Buffer.alloc(16)
    check(client(hwnd,box),'GetClientRect')
    const w=box.readInt32LE(8), h=box.readInt32LE(12)
    report.client={width:w,height:h}
    assert.ok(w>=780&&w<5000&&h>=580&&h<4500)
    report.screenshots=[]
    async function shot(label,hasLongBreak) {
      await delay(400)
      report.samples={}
      const frame=await until(()=>{
        for(const method of ['BitBlt','PrintWindow']){
          assert.ok(owned())
          let image
          try { image=snapshot(hwnd,w,h,method) }catch(e){report.samples[method]=e.message;continue}
          report.samples[method]=[image.card,image.longBreak]
          if(image.card<2000)continue
          if((image.longBreak>40)===hasLongBreak)return image
        }
      },label+' native pixels')
      const bytes=png(w,h,frame.pixels)
      writeFileSync(join(output,label+'.png'),bytes)
      delete report.samples
      report.screenshots.push({label,method:frame.method,cardPixels:frame.card,
        longBreakPixels:frame.longBreak,sha256:createHash('sha256').update(bytes).digest('hex')})
    }
    async function click(old,id,name,expected){
      assert.ok(owned())
      const marker=messages.length
      await invoke(hwnd,report.pid,name)
      const event=await until(()=>messages.slice(marker).find(m=>m.type==='event'&&m.revision===old.revision&&
        m.events.some(e=>e.name==='onClick'&&e.id===id)), 'click for token '+id)
      const next=await until(()=>messages.slice(marker).find(m=>m.type==='commit'&&m.revision>old.revision&&
        m.ack===event.serial&&includes(m,expected)),expected)
      report.actions.push({id,name,method:'UIAutomation.Invoke',from:old.revision,to:next.revision,ack:next.ack,expected})
      return next
    }

    const first=await until(()=>messages.find(m=>m.type==='commit'&&includes(m,'1h 55m')),'initial React commit')
    assert.ok(includes(first,'4 sessions'))
    const plus=flat(first.nodes).find(n=>n.kind==='Button'&&n.props.ariaLabel==='More sessions')
    assert.ok(plus)
    report.actions=[]
    await shot('first',false)
    const second=await click(first,plus.id,'More sessions','2h 35m')
    await shot('more',true)
    const reset=flat(second.nodes).find(n=>n.kind==='Button'&&n.props.text==='Reset')
    assert.ok(reset)
    const last=await click(second,reset.id,'Reset','1h 55m')
    await shot('reset',false)
    assert.ok(includes(last,'4 sessions'))
    assert.ok(includes(second,'5 sessions'))
    send(0x10)
    await until(()=>done,'graceful host exit')
    assert.deepEqual(report.nodeExit,{code:0,signal:null})
    assert.equal(wait(native,2000),0)
    report.nativeExit=code(native)
    assert.equal(report.nativeExit,0)
    report.passed=true
  }finally{
    if(owned())send(0x10)
    for(let i=0;i<80&&!done;i++)await delay(40)
    if(!done)child.kill()
    if(native)close(native)
    report.stderr=stderr
    writeFileSync(join(output,'trace.jsonl'),messages.map(m=>JSON.stringify(m)).join('\n')+'\n')
  }
}

mkdirSync(output,{recursive:true})
assert.ok(existsSync(entry)&&existsSync(binary),'Build the Windows CPUI demo first')
if(process.argv[2]==='--isolated'){
  const report={desktop:process.argv[3],passed:false}
  try {
    confirmDesktop(report.desktop)
    user.func('void* __stdcall SetThreadDpiAwarenessContext(intptr_t)')(-4)
    await planner(report)
  } catch(e) {report.error=e.stack;process.exitCode=1}
  finally {writeFileSync(join(output,'verification.json'),JSON.stringify(report,null,2)+'\n')}
}else isolated()
