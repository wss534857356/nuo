// WDDM per-process usage, across adapters. For Chromium/WebGPU pass the GPU
// process PID from the same browser's CDP SystemInfo.getProcessInfo response.
// Sample outside timed sections, e.g. every 500–1000 ms. The GPU process can
// serve multiple tabs, and these counters do not isolate individual resources.
import {createRequire} from 'node:module'

const moreData=0x800007d2 // PDH_MORE_DATA
const format=0x400|0x1000 // PDH_FMT_LARGE | PDH_FMT_NOSCALE (bytes)
const unavailable=reason=>({reason,sample:()=>null,dispose(){}})

export function gpuMemory(){
  if(process.platform!=='win32')return unavailable('WDDM requires Windows')
  const koffi=createRequire(new URL('../../../runtime/package.json',import.meta.url))('koffi')
  const pdh=koffi.load('pdh.dll')
  const open=pdh.func('uint32_t __stdcall PdhOpenQueryW(str16,uintptr_t,_Out_ void**)')
  const add=pdh.func('uint32_t __stdcall PdhAddEnglishCounterW(void*,str16,uintptr_t,_Out_ void**)')
  const collect=pdh.func('uint32_t __stdcall PdhCollectQueryData(void*)')
  const read=pdh.func('uint32_t __stdcall PdhGetFormattedCounterArrayW(void*,uint32_t,_Inout_ uint32_t*,_Out_ uint32_t*,void*)')
  const close=pdh.func('uint32_t __stdcall PdhCloseQuery(void*)')
  const item=koffi.struct({name:'str16',value:koffi.struct({status:'uint32_t',bytes:'int64_t'})})
  const query=[null],dedicated=[null],shared=[null]
  function dispose(){
    if(query[0])close(query[0])
    query[0]=null
  }
  const error=open(null,0,query)||
    add(query[0],'\\GPU Process Memory(*)\\Dedicated Usage',0,dedicated)||
    add(query[0],'\\GPU Process Memory(*)\\Shared Usage',0,shared)
  if(error){
    dispose()
    return unavailable('WDDM PDH initialization failed: 0x'+error.toString(16))
  }

  // PDH stores the instance strings inside the caller's buffer. Decode them
  // before reusing it for the other counter. Re-size if the instance set grew.
  let buffer=Buffer.alloc(0)
  function instances(counter,prefix){
    const count=[0],size=[buffer.length]
    let status=read(counter,format,size,count,buffer.length?buffer:null)
    if(status===moreData){
      if(size[0]<=buffer.length){
        // PDH doesn't guarantee a new size for a nonempty undersized buffer.
        size[0]=0
        if(read(counter,format,size,count,null)!==moreData)return null
      }
      buffer=Buffer.alloc(size[0])
      status=read(counter,format,size,count,buffer)
    }
    if(status||!count[0]||count[0]*koffi.sizeof(item)>buffer.length)return null
    const values=new Map()
    for(const {name,value} of koffi.decode(buffer,item,count[0])){
      if(!name?.startsWith(prefix))continue // pid_12_ must not match pid_123_
      const bytes=Number(value.bytes)
      // Only PDH_CSTATUS_VALID_DATA and PDH_CSTATUS_NEW_DATA are usable.
      if(value.status>1||!Number.isSafeInteger(bytes)||bytes<0||values.has(name))return null
      values.set(name,bytes)
    }
    return values.size?values:null
  }

  function sample(pid){
    if(!query[0]||!Number.isInteger(pid)||pid<1||pid>0xffffffff)return null
    if(collect(query[0]))return null
    const prefix='pid_'+pid+'_'
    const a=instances(dedicated[0],prefix),b=instances(shared[0],prefix)
    if(!a||!b||a.size!==b.size)return null
    let local=0,system=0
    for(const [instance,bytes] of a){
      if(!b.has(instance))return null
      local+=bytes
      system+=b.get(instance)
    }
    return {pid,dedicatedMiB:local/1048576,sharedMiB:system/1048576,instances:a.size}
  }
  return {sample,dispose}
}
