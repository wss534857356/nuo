const $=id=>document.getElementById(id)
const phases={plain:'原图',filter:'背景滤镜',frosted:'磨砂玻璃',liquid:'液态双镜片',merged:'镜片融合',bypass:'关闭效果',release:'释放缓存',near:'万卡近景',all:'万卡全览'}
const fields=['privateMiB','workingSetMiB','dedicatedMiB','sharedMiB']
const mib=bytes=>bytes/1048576
const number=n=>Number.isFinite(n)?n.toFixed(2):'—'
function show(key,n){
  const label=$(key),value=number(n)
  if(label.dataset.value===value)return
  label.dataset.value=value
  const unit=document.createElement('small')
  unit.textContent=value==='—'?'':'MiB'
  label.replaceChildren(value,unit)
}

export function memoryPanel(demo){
  let timer,phase='',lastSample=0
  const report=window.payload.measurements
  function update(){
    const ready=demo.ready
    $('walk').disabled=!ready
    if(!ready){$('release').disabled=true;return}
    const r=demo.resources()
    const total=r.atlasBytes+r.backingBytes+r.materialBytes+r.bufferBytes
    show('wasm',mib(r.wasmBytes))
    show('owned',mib(total))
    show('textures',mib(r.materialBytes))
    $('release').disabled=!r.materialBytes
    const live=lastSample&&performance.now()-lastSample<3000
    if(lastSample&&!live)for(const field of fields)show(field,null)
    const state=!r.materialBytes?'玻璃纹理未分配':r.materialCount?'玻璃纹理使用中':'玻璃纹理已缓存'
    const hint=[phase,live?'系统实时采样':lastSample?'系统采样已中断':'仅显示渲染器分配',state].filter(Boolean).join(' · ')
    if($('memoryHint').textContent!==hint)$('memoryHint').textContent=hint
  }
  // Only the local Windows launcher provides these PID-scoped readings.
  demo.receiveMemory=sample=>{
    if(!lastSample){
      for(const el of document.querySelectorAll('[data-live]'))el.hidden=false
      $('values').classList.add('live')
    }
    lastSample=performance.now()
    for(const key of fields)show(key,sample[key])
    $('aboutLive').textContent='Windows 每秒约两次采样。页面渲染进程 PID '+sample.rendererPid+
      '，浏览器 GPU 进程 PID '+(sample.gpuPid??'未知')+'。进程计数包含浏览器开销。横线代表未读到数据。'
    update()
  }
  function stop(){
    clearTimeout(timer)
    timer=undefined
    phase=''
    $('walk').textContent='演示占用'
    update()
  }
  $('walk').onclick=()=>{
    if(timer!==undefined)return stop()
    const steps=Object.keys(phases)
    let i=0
    function next(){
      if(!demo.ready||i===steps.length)return stop()
      const key=steps[i++]
      phase=i+'/'+steps.length+' '+phases[key]
      demo.step(key)
      timer=setTimeout(next,2100)
    }
    $('walk').textContent='停止演示'
    next()
  }
  for(const event of ['pointerdown','wheel','input']){
    document.querySelector('main').addEventListener(event,()=>{if(timer!==undefined)stop()},{capture:true,passive:true})
  }
  $('release').onclick=()=>{stop();demo.step('release')}
  function table(){
    if(!report)return
    const backend=$('sampleBackend').value
    const compare=backend==='native'&&report.previous
    const before=compare&&$('beforeDX12').checked
    const meta=backend==='native'&&!before&&report.native?report.native:report
    const rows=before?report.previous:report.summary[backend]
    $('dx12Compare').hidden=!compare
    if(compare){
      const delta=$('dx12Delta')
      delta.replaceChildren()
      for(const [key,title] of [['privateMiB','进程私有'],['workingSetMiB','工作集'],['dedicatedMiB','专用显存']]){
        const old=report.previous.merged[key],current=report.summary.native.merged[key]
        const item=document.createElement('div'),change=document.createElement('b')
        if(old>0&&Number.isFinite(current))change.textContent='↓ '+((1-current/old)*100).toFixed(1)+'%'
        const value=document.createElement('strong'),initial=document.createElement('small')
        initial.textContent=number(old)+' → '
        value.append(initial,number(current))
        item.append(change,title,value)
        delta.append(item)
      }
    }
    $('samples').replaceChildren()
    for(const [phase,values] of Object.entries(rows)){
      const tr=document.createElement('tr')
      for(const name of [phases[phase],...fields.map(k=>number(values[k])),number(values.ownedMiB),number(values.materialMiB)]){
        const td=document.createElement('td')
        td.textContent=name
        tr.append(td)
      }
      $('samples').append(tr)
    }
    $('sampleContext').textContent=meta.date+' · '+meta.adapter+' · '+meta.rounds+' 轮中位数 · '+
      (backend==='native'?'原生 DX12 窗口，1080 × 660，两类系统计数来自同一进程。':
       '独立无头 Edge，1140 × 740。私有内存取页面渲染进程，专用显存和共享内存取 GPU 进程。')+
      '这是启动 10 秒后开始的历史测量，工作集含共享驻留页。横线代表未读到数据。'
  }
  $('sampleBackend').onchange=table
  $('beforeDX12').onchange=table
  $('memoryDetails').onclick=()=>{
    if(!demo.ready)return
    const r=demo.resources()
    $('breakdown').textContent='当前 Nuo 分配 · 图集 '+number(mib(r.atlasBytes))+' · 底图 '+number(mib(r.backingBytes))+
      ' · 玻璃纹理 '+number(mib(r.materialBytes))+' · GPU 缓冲区 '+number(mib(r.bufferBytes))+' MiB。关闭效果会保留玻璃纹理，可手动释放。'
    $('history').hidden=!report
    $('beforeDX12').checked=false
    $('sampleBackend').value=$('engine').value
    if(!lastSample)$('aboutLive').textContent='如需实时查看系统内存与显存，请在本机双击「实时占用.cmd」启动独立 Edge 窗口。'
    table()
    $('resourceReport').showModal()
  }
  $('dismiss').onclick=()=>$('resourceReport').close()
  setInterval(update,500)
  return {update}
}
