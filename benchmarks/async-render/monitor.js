const byId = id => document.getElementById(id)
const now = () => performance.timeOrigin + performance.now()
const payload = JSON.parse(byId('payload').textContent)
byId('payload').remove()
const names = {main:'A · 主线程',worker:'B · Worker'}
const colors = {main:'#c7702e',worker:'#067363'}
const headings = ['计算时长','动画回调','定时器回调','定时器晚到','应用回调等待']
const sceneSelector = '[data-testid="landscape"]'
const number = n => n.toFixed(1)
const pause = n => new Promise(resolve => setTimeout(resolve,n))
const afterPaint = () => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
const results = []
const clicks = []
let capture, loaded, busy = false, taps = 0
let began = now()

// Samples are taken on the parent document's main thread, using callback
// execution times rather than rAF's frame timestamp (which can be earlier).
function animate() {
  const t=now()
  if (capture) capture.raf.push(t)
  const position=(1-Math.cos(t*Math.PI/1250))*.5
  byId('dot').style.left='calc('+(position*100)+'% - '+(position*15)+'px)'
  requestAnimationFrame(animate)
}
requestAnimationFrame(animate)
setInterval(()=>{
  const t=now()
  if(capture) capture.timers.push(t)
  byId('clock').textContent=((Math.floor((t-began)/10)%10000)/100).toFixed(2).padStart(5,'0')
},20)
byId('tap').addEventListener('click',e=>{
  const t=now()
  const click={at:t,created:performance.timeOrigin+e.timeStamp,trusted:e.isTrusted}
  if(capture)capture.taps.push(click)
  clicks.push(click)
  byId('taps').textContent=String(++taps)
  byId('tapNote').textContent='网页在 '+((t-began)/1000).toFixed(2)+' 秒时收到点击'
})

for(const [mode,name] of Object.entries(names)) {
  const row=document.querySelector('[data-mode='+mode+']')
  row.innerHTML='<div class="grid"><div class="name"><b>'+name[0]+'</b>'+name.slice(4)+'</div>'+
    headings.map(h=>'<div class="value" data-label="'+h+'">—</div>').join('')+
    '</div><div class="bar"><canvas width="900" height="20" aria-hidden="true"></canvas>'+
    '<span class="traceText">尚未运行</span><button class="again" disabled>单跑 '+name[0]+'</button></div>'
  row.querySelector('button').onclick=()=>start([mode])
}
function controls(locked) {
  for(const button of document.querySelectorAll('#compare,.again')) button.disabled=locked
}
function report(error) {
  byId('error').hidden=false
  byId('error').textContent=String(error.message||error)+'。请保持窗口可见，再点击单跑重试。'
  byId('state').textContent='未完成'
  loaded=null
}
function check(yes,message) { if(!yes) throw Error(message) }
function metrics(doc) {
  const tag=doc.querySelector('[data-testid^="timing|"]')?.dataset.testid
  if(!tag)return null
  const [,thread,start,end,count,reply]=tag.split('|')
  return {thread,start:+start,end:+end,count:+count,reply:+reply}
}
function validateCanvas(element,night,reply) {
  const canvas=element.querySelector('canvas')
  check(canvas?.width===50 && canvas.height===20,'画布尺寸不符')
  const image=canvas.getContext('2d').getImageData(0,0,50,20).data
  let matches=0
  for(let i=0;i<1000;i++) {
    const rgb=image[i*4]*65536+image[i*4+1]*256+image[i*4+2]
    if(image[i*4+3]===255 && rgb===parseInt(pixel(i,night,reply).slice(1),16)) matches++
  }
  return matches
}
function snapshot(doc) {
  const el=doc.querySelector(sceneSelector)
  if(!el?.dataset.revision)return null
  const data=el.dataset
  return { session:+data.session,view:+data.view,revision:+data.revision,bytes:+data.packetBytes,
    kind:+data.packetKind,rects:+data.shapeCount,raster:data.rasterMode,painted:+data.paintedCount }
}
function inspect(doc) {
  const failure=doc.querySelector('#failure:not([hidden]),.ui-notice:not([hidden]),.ui-retry')
  if(failure)throw Error(failure.textContent.trim())
  const fallback=doc.querySelector('#app')?.dataset.workerFallback
  if(fallback)throw Error('本机 Worker 不可用，已排除回退结果 · '+fallback)
}
async function waitFor(test,message) {
  const end=now()+15000
  while(!test()) {
    if(now()>end)throw Error(message)
    await pause(25)
  }
}
async function openMode(mode) {
  if(loaded?.mode===mode && !loaded.used)return loaded
  byId('mode').textContent=names[mode]
  byId('state').textContent='准备 '+names[mode]
  byId('phase').textContent='装入 Wasm 和 CanvasKit…'
  document.body.classList.toggle('worker',mode==='worker')
  const frame=document.createElement('iframe')
  frame.title='Nuo 渲染的像素山谷'
  frame.tabIndex=-1
  frame.srcdoc=payload.template.replace('data-nuo-entry="__THREAD__"','data-nuo-entry="'+mode+'"')
  byId('mount').replaceChildren(frame)
  await waitFor(()=>{
    const doc=frame.contentDocument
    if(!doc)return false
    inspect(doc)
    return metrics(doc) && snapshot(doc) && doc.querySelector(sceneSelector+' canvas')
  },'应用首次绘制超时')
  await afterPaint()
  const doc=frame.contentDocument
  check(doc.getElementById('app').dataset.render===mode && metrics(doc).thread===mode,'运行位置不匹配')
  const first=snapshot(doc)
  first.matches=validateCanvas(doc.querySelector(sceneSelector),false,false)
  check(first.rects===1000&&first.matches===1000,'首帧像素校验失败')
  byId('phase').textContent='日间 · 画布就绪'
  byId('packet').textContent='1,000 个矩形'
  loaded={mode,frame,doc,first,used:false}
  return loaded
}
function key(frame,value) {
  const win=frame.contentWindow
  win.dispatchEvent(new win.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true}))
}
function renderResult(r) {
  const row=document.querySelector('[data-mode='+r.mode+']')
  const values=[number(r.duration),r.frames,r.ticks,number(r.late),number(r.replyDelay)]
  row.querySelectorAll('.value').forEach((cell,i)=>{
    cell.innerHTML=values[i]+' <span>'+(i===1||i===2?'次':'ms')+'</span>'
  })
  const canvas=row.querySelector('canvas')
  const ctx=canvas.getContext('2d')
  ctx.clearRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle=colors[r.mode]
  for (const offset of r.frameOffsets) ctx.fillRect(offset*canvas.width/r.duration,2,3,16)
  row.querySelector('.traceText').textContent='总延迟 '+Math.round(r.totalDelay)+' ms · 像素 '+r.matches+'/1000'
}
async function measure(mode) {
  const sample=await openMode(mode)
  sample.used=true
  const {doc,frame,first}=sample
  byId('state').textContent=names[mode]+' 计算中'
  byId('phase').textContent='从白天切换到夜晚…'
  byId('pulse').textContent='等候网页定时器'
  byId('reading').textContent='本轮会在开始后 120 ms 向应用发送第二次输入，看它何时点亮窗户。'
  await afterPaint()
  const trace={raf:[],timers:[],taps:[]}
  const history=[first]
  function record(){
    const data=snapshot(doc)
    if(data && data.revision!==history.at(-1).revision) {
      const matches=validateCanvas(doc.querySelector(sceneSelector),true,data.revision>=first.revision+2)
      history.push({...data,seen:now(),matches})
    }
  }
  const observer=new MutationObserver(record)
  observer.observe(doc.getElementById('app'),{subtree:true,attributes:true,attributeFilter:['data-revision']})
  let timer
  try {
    check(!document.hidden,'请切回前台运行')
    capture=trace
    const triggered=began=now()
    let ping=0
    window.dispatchEvent(new CustomEvent('nuo-benchmark-start',{detail:{mode,triggered}}))
    timer=setTimeout(()=>{
      ping=now()
      byId('pulse').textContent='网页已响应'
      key(frame,'Enter')
    },120)
    key(frame,' ')
    await waitFor(()=>{
      inspect(doc)
      check(!document.hidden,'页面已切到后台')
      return metrics(doc)?.reply>0 && snapshot(doc)?.revision>=first.revision+2
    },'等待应用回调或最终画布超时')
    await afterPaint()
    record()
    const {start,end,count,thread,reply}=metrics(doc)
    const last=history.at(-1)
    check(mode===thread && start>=triggered-1 && end>start && count===1000,'业务计算标记异常')
    check(last.session===first.session && last.view===first.view && last.rects===1000,'场景版本不一致')
    check(history.length===3&&history.every(data=>data.matches===1000),'中间版本的画面校验失败')
    check(ping>0 && reply>=ping-1,'第二次输入时间异常')
    const during=t=>t>start&&t<end
    const frameOffsets=trace.raf.filter(during).map(t=>t-start)
    const tickOffsets=trace.timers.filter(during).map(t=>t-start)
    const matches=validateCanvas(doc.querySelector(sceneSelector),true,true)
    check(matches===1000,'最终窗口颜色或场景像素不符')
    const result={mode,thread,start,end,count,triggered,ping,reply,duration:end-start,
      frames:frameOffsets.length,ticks:tickOffsets.length,frameOffsets,tickOffsets,
      late:Math.max(0,ping-triggered-120),replyDelay:Math.max(0,reply-ping),
      totalDelay:Math.max(0,reply-triggered-120),
      sentDuring:during(ping),callbackDuring:during(reply),clicks:trace.taps,
      tapsDuring:trace.taps.filter(t=>during(t.at)).length,history,matches}
    results.push(result)
    renderResult(result)
    byId('phase').textContent='夜间 · 小屋已亮灯'
    byId('packet').textContent='RSC2 · v'+last.revision+' · '+last.bytes+' B'
    return result
  }finally{
    capture=null
    observer.disconnect()
    clearTimeout(timer)
  }
}
async function start(modes) {
  if(busy)return
  busy=true
  controls(true)
  byId('error').hidden=true
  try {
    for(const mode of modes) await measure(mode)
    byId('state').textContent='画面校验通过'
    const main=results.findLast(r=>r.mode==='main')
    const worker=results.findLast(r=>r.mode==='worker')
    byId('reading').textContent=main&&worker?
      '主线程计算时记录到 '+main.frames+' 次动画回调，使用 Worker 时记录到 '+worker.frames+' 次。'+
      (worker.sentDuring&&!worker.callbackDuring?'B 中网页能按时发出输入，Nuo 仍要等计算结束后才能处理。':'每根短线对应一次动画回调。'):
      '每根短线代表一次主线程动画回调。选择另一个模式可以补全对照。'
  }catch(e){report(e)}
  finally{
    byId('pulse').textContent='实时采样'
    busy=false
    controls(false)
  }
}
byId('compare').onclick=()=>start(['main','worker'])
window.demo={results,clicks,manifest:payload.manifest,get busy(){return busy},start}
openMode('main').then(()=>{
  byId('state').textContent='准备就绪'
  controls(false)
}).catch(e=>{report(e);controls(false)})
