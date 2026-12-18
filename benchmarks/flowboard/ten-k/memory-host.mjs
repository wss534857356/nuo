// Windows-only, no browser debug listener or web server. A fresh Edge process
// keeps other open windows out of the sample. Re-check the GPU PID on every tick.
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {monitor} from '../cpui/memory.mjs'
import {gpuMemory} from './gpu-memory.mjs'

export const url=new URL('build/materials.html',import.meta.url)

export async function webCounters(browser,page){
  const memory=await monitor(browser,page)
  const gpu=gpuMemory()
  const session=await browser.newBrowserCDPSession()
  return {
    async sample(){
      const m=await memory.sample()
      const {processInfo}=await session.send('SystemInfo.getProcessInfo')
      const processes=processInfo.filter(p=>p.type==='GPU')
      const gpuPid=processes.length===1?processes[0].id:null
      const usage=gpu.sample(gpuPid)
      return {
        rendererPid:m.pid,gpuPid,privateMiB:m.privateMiB,workingSetMiB:m.workingSetMiB,
        dedicatedMiB:usage?.dedicatedMiB??null,sharedMiB:usage?.sharedMiB??null,
      }
    },
    async dispose(){
      memory.dispose()
      gpu.dispose()
      await session.detach().catch(()=>{})
    }
  }
}

export function nativeCounters(pid){
  const koffi=createRequire(new URL('../../../runtime/package.json',import.meta.url))('koffi')
  const kernel=koffi.load('kernel32.dll')
  const open=kernel.func('void* __stdcall OpenProcess(uint32_t,int,uint32_t)')
  const close=kernel.func('int __stdcall CloseHandle(void*)')
  const get=kernel.func('int __stdcall K32GetProcessMemoryInfo(void*,void*,uint32_t)')
  const counters=koffi.struct({
    cb:'uint32_t',pageFaultCount:'uint32_t',
    peakWorkingSetSize:'size_t',workingSetSize:'size_t',
    quotaPeakPagedPoolUsage:'size_t',quotaPagedPoolUsage:'size_t',
    quotaPeakNonPagedPoolUsage:'size_t',quotaNonPagedPoolUsage:'size_t',
    pagefileUsage:'size_t',peakPagefileUsage:'size_t',privateUsage:'size_t',
  })
  const buf=Buffer.alloc(koffi.sizeof(counters))
  const handle=open(0x1000,0,pid)
  if(!handle)throw Error('Cannot read native process '+pid)
  const gpu=gpuMemory()
  return {
    sample(){
      if(!get(handle,buf,buf.length))throw Error('Failed to read native process memory')
      const m=koffi.decode(buf,counters),usage=gpu.sample(pid)
      return {rendererPid:pid,gpuPid:pid,privateMiB:Number(m.privateUsage)/1048576,
        workingSetMiB:Number(m.workingSetSize)/1048576,
        dedicatedMiB:usage?.dedicatedMiB??null,sharedMiB:usage?.sharedMiB??null}
    },
    dispose(){close(handle);gpu.dispose()}
  }
}

function recorder(){
  const path=fileURLToPath(new URL('build/nuo-memory.mp4',import.meta.url))
  const encoder=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe','-vcodec','png',
    '-framerate','2','-i','pipe:0','-vf','fps=30,format=yuv420p','-c:v','libx264','-preset','fast',
    '-crf','16','-movflags','+faststart','-an',path],{windowsHide:true,stdio:['pipe','ignore','inherit']})
  const closed=once(encoder,'close')
  return {
    async save(page){
      const image=await page.screenshot()
      if(!encoder.stdin.write(image))await once(encoder.stdin,'drain')
    },
    async finish(){
      encoder.stdin.end()
      const [code]=await closed
      if(code!==0)throw Error('Video export failed: '+code)
      console.log(path)
    }
  }
}
async function live(){
  const record=process.argv.includes('--record')
  const verify=record||process.argv.includes('--verify')
  const browser=await chromium.launch({
    channel:'msedge',headless:verify,args:['--mute-audio','--start-maximized']
  })
  let counter,video
  try{
    const page=await browser.newPage({viewport:verify?{width:1710,height:1010}:null,offline:true})
    await page.goto(url.href+'?plain')
    await page.waitForFunction(()=>window.materialLab?.ready||window.materialLab?.error)
    const error=await page.evaluate(()=>materialLab.error)
    if(error)throw Error(error)
    counter=await webCounters(browser,page)
    if(record){
      await delay(10000)
      video=recorder()
    }
    let n=0
    const phases=new Set()
    while(!page.isClosed()&&browser.isConnected()){
      const start=performance.now()
      if(page.url().split('?')[0].split('#')[0]!==url.href)break
      const sample=await counter.sample()
      await page.evaluate(({sample,url})=>{
        if(location.href.split('?')[0].split('#')[0]===url)window.materialLab?.receiveMemory(sample)
      },{sample,url:url.href})
      if(verify){
        if(!n)await page.click('#walk')
        const step=await page.locator('#memoryHint').textContent()
        const phase=/^(\d+)\/9/.exec(step)?.[1]
        if(phase)phases.add(phase)
        if(phase==='5'&&!phases.has('preview')){
          await page.screenshot({path:fileURLToPath(new URL('build/live-meter.png',import.meta.url))})
          phases.add('preview')
        }
        if(video)await video.save(page)
        if(++n>=42){
          const state=await page.evaluate(()=>[materialLab.visible,materialLab.error,document.querySelector('#privateMiB').dataset.value])
          if(phases.size!==10||state[0]!==10000||state[1]||!(Number(state[2])>0))throw Error('Live panel failed '+JSON.stringify(state))
          console.log('Live playback passed',state,sample)
          break
        }
      }
      await delay(Math.max(0,500-(performance.now()-start)))
    }
  }catch(e){
    if(verify||browser.isConnected()&&!/Target page, context or browser has been closed/.test(e.message))throw e
  }finally{
    await counter?.dispose()
    await browser.close()
    await video?.finish()
  }
}
if(import.meta.main)await live()
