// Exercise the normal interactive build. The test and its children inherit a
// private Win32 desktop. Never switch desktops or synthesize global input.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'

assert.ok(process.platform==='win32'&&process.arch==='x64','Requires Windows x64')
const koffi=createRequire(new URL('../../../runtime/package.json',import.meta.url))('koffi')
const user=koffi.load('user32.dll'),kernel=koffi.load('kernel32.dll')
const build=fileURLToPath(new URL('build/',import.meta.url))
const report=join(build,'windows','edit-checks.json')
const self=fileURLToPath(import.meta.url)

function isolated(){
  const name='nuo-edit-'+randomUUID()
  const create=user.func('void* CreateDesktopW(str16,void*,void*,uint32_t,uint32_t,void*)')
  const close=user.func('int CloseDesktop(void*)')
  const release=kernel.func('int CloseHandle(void*)')
  const wait=kernel.func('uint32_t WaitForSingleObject(void*,uint32_t)')
  // STARTUPINFOW.lpDesktop selects the desktop before the first HWND exists.
  const start=koffi.struct('Startup',{
    cb:'uint32_t',reserved:'void*',desktop:'str16',title:'str16',fields:koffi.array('uint32_t',8),
    show:'uint16_t',cbReserved:'uint16_t',more:'void*',input:'void*',output:'void*',error:'void*',
  })
  koffi.struct('ProcessInfo',{process:'void*',thread:'void*',pid:'uint32_t',tid:'uint32_t'})
  const launch=kernel.func('int CreateProcessW(str16,void*,void*,void*,int,uint32_t,void*,str16,Startup*,_Out_ ProcessInfo*)')
  const desktop=create(name,null,null,0,0xc7,null)
  assert.ok(desktop,'CreateDesktopW')
  const child={}
  try{
    const args=Buffer.from('"'+process.execPath+'" "'+self+'" --isolated '+name+'\0','utf16le')
    const info={cb:koffi.sizeof(start),desktop:name}
    assert.ok(launch(process.execPath,args,null,null,0,0x08000000,null,build,info,child),'CreateProcessW')
    assert.equal(wait(child.process,90000),0,'Private desktop test timed out')
    const result=JSON.parse(readFileSync(report,'utf8'))
    assert.equal(result.desktop,name,'Missing report for this run')
    assert.ok(result.passed,result.error)
    console.log(JSON.stringify(result,null,2))
  }finally{
    if(child.thread)release(child.thread)
    if(child.process)release(child.process)
    close(desktop)
  }
}

function confirmDesktop(name){
  const tid=kernel.func('uint32_t GetCurrentThreadId()')()
  const desktop=user.func('void* GetThreadDesktop(uint32_t)')(tid)
  const data=Buffer.alloc(512)
  const info=user.func('int GetUserObjectInformationW(void*,int,void*,uint32_t,void*)')
  assert.match(name,/^nuo-edit-[a-f0-9-]{36}$/)
  assert.ok(info(desktop,2,data,data.length,null))
  assert.equal(data.toString('utf16le').split('\0')[0],name,'Refusing to use the interactive desktop')
  user.func('void* SetThreadDpiAwarenessContext(intptr_t)')(-4)
}

const find=user.func('void* FindWindowExW(void*,void*,str16,str16)')
const owner=user.func('uint32_t GetWindowThreadProcessId(void*,void*)')
const visible=user.func('int IsWindowVisible(void*)')
const post=user.func('int PostMessageW(void*,uint32_t,uintptr_t,intptr_t)')
const textMessage=user.func('intptr_t SendMessageTimeoutW(void*,uint32_t,uintptr_t,void*,uint32_t,uint32_t,void*)')
async function exercise(all){
  const child=spawn(process.execPath,[join(build,'windows.cjs'),...(all?['--all']:[])],{
    cwd:build,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,NUO_FLOWBOARD_TRACE:'1'},
  })
  let hwnd,pid,problem,stderr=''
  const messages=[]
  createInterface({input:child.stdout}).on('line',line=>{
    try{messages.push(JSON.parse(line))}catch{problem=Error('Invalid trace: '+line.slice(0,120))}
  })
  child.stderr.on('data',data=>{stderr+=data})
  child.on('error',e=>{problem=e})
  const last=type=>messages.findLast(m=>m.type===type)
  const owned=h=>{
    const buf=Buffer.alloc(4)
    return h&&child.exitCode===null&&owner(h,buf)&&buf.readUInt32LE()===pid
  }
  const send=(h,msg,w=0,l=0)=>{
    assert.ok(owned(h),'Expected HWND owned by the launched native child')
    assert.ok(post(h,msg,w,l),'PostMessageW')
  }
  async function until(test,what){
    const deadline=Date.now()+7000
    do{
      if(problem)throw problem
      const value=test()
      if(value)return value
      if(child.exitCode!==null)break
      await delay(25)
    }while(Date.now()<deadline)
    throw Error('Waiting for '+what+' failed. '+stderr)
  }
  const editor=()=>{
    assert.ok(owned(hwnd))
    const edit=find(hwnd,null,'Edit',null)
    if(!edit)return null
    assert.ok(owned(edit)&&!find(hwnd,edit,'Edit',null),'Expected exactly one EDIT child')
    return edit
  }
  const text=edit=>{
    assert.ok(owned(edit))
    const buf=Buffer.alloc(256)
    assert.ok(textMessage(edit,0x000d,128,buf,2,1500,null)) // WM_GETTEXT
    return buf.toString('utf16le').split('\0')[0]
  }
  const type=(edit,value)=>{
    send(edit,0x102,1) // Ctrl+A followed by Unicode WM_CHARs, no clipboard.
    for(const ch of value)send(edit,0x102,ch.charCodeAt(0))
  }
  const key=(edit,k)=>{send(edit,0x100,k,1);send(edit,0x101,k,0xc0000001)}
  const click=p=>{send(hwnd,0x200,0,p);send(hwnd,0x201,1,p);send(hwnd,0x202,0,p)}
  try{
    pid=(await until(()=>last('window'),'native PID')).pid
    hwnd=await until(()=>{
      const h=find(null,null,null,'Nuo Flowboard · wgpu')
      return owned(h)&&visible(h)&&h
    },'visible board')
    const first=await until(()=>last('commit'),'initial presentation')
    const {width,height,adapter}=last('ready')
    const scale=Math.min(1140/width,740/height)
    const point=(x,y)=>Math.round(x)|(Math.round(y)<<16)
    const card=point(570+(first.x-width/2)*scale,370+(first.y-height/2)*scale)
    assert.equal(editor(),null)
    const open=async()=>{
      click(card);click(card)
      return until(()=>{const e=editor();return e&&visible(e)&&e},'double-click editor')
    }
    let edit=await open()
    const original=text(edit),title='原生标题甲'
    assert.ok(original.length>0)
    send(edit,0x10d) // Simulate WM_IME_STARTCOMPOSITION, not a system IME switch.
    key(edit,13)
    await delay(100)
    assert.equal(editor(),edit,'Enter during composition must not close the editor')
    send(edit,0x10e)
    type(edit,title)
    await until(()=>text(edit)===title,'Unicode input')
    key(edit,13)
    await until(()=>!editor()&&last('rename')?.value===title,'Enter commit')
    edit=await open()
    assert.equal(text(edit),title)
    type(edit,'取消')
    key(edit,27)
    await until(()=>!editor()&&last('cancelEdit'),'Escape cancellation')
    edit=await open()
    assert.equal(text(edit),title)
    type(edit,'失焦提交')
    await until(()=>text(edit)==='失焦提交','second edit')
    click(point(17,84))
    await until(()=>!editor()&&last('rename')?.value==='失焦提交','blur commit')
    const end=card+point(28,14)
    send(hwnd,0x200,0,card);send(hwnd,0x201,1,card);send(hwnd,0x200,1,end)
    const patch=await until(()=>last('commit')?.patch&&last('commit'),'drag after rename')
    assert.equal(patch.changed,3)
    send(hwnd,0x202,0,end)
    await until(()=>last('commit').revision>patch.revision,'release')
    click(end)
    await delay(150)
    assert.equal(editor(),null,'A drag followed by one click is not a double-click')
    assert.equal(messages.filter(m=>m.type==='edit').length,3)
    const renames=messages.filter(m=>m.type==='rename').map(m=>m.value)
    assert.deepEqual(renames,[title,'失焦提交'])
    send(hwnd,0x10)
    await until(()=>child.exitCode!==null,'graceful exit')
    assert.equal(child.exitCode,0,stderr)
    return {all,adapter,original,renames,dragRevision:patch.revision,changed:patch.changed}
  }finally{
    if(owned(hwnd))send(hwnd,0x10)
    for(let i=0;i<50&&child.exitCode===null;i++)await delay(40)
    if(child.exitCode===null)child.kill()
  }
}

if(process.argv[2]==='--isolated'){
  const result={desktop:process.argv[3],passed:false}
  try{
    confirmDesktop(result.desktop)
    result.views=[await exercise(false),await exercise(true)]
    result.passed=true
  }catch(e){result.error=e.stack;process.exitCode=1}
  writeFileSync(report,JSON.stringify(result,null,2)+'\n')
}else{
  mkdirSync(join(build,'windows'),{recursive:true})
  isolated()
}
