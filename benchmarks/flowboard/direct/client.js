(()=>{
  const get=id=>document.getElementById(id)
  const {core,kit,logo,inputs,results,reference,fiber}=JSON.parse(get('assets').textContent)
  get('compare').onclick=()=>get('fiber').showModal()
  for(const [key,value] of Object.entries(fiber))get(key).textContent=value.toFixed(2)
  const library=get('lab').textContent
  get('assets').remove()
  get('lab').remove()
  const params=new URLSearchParams(location.search)
  const tools=[...document.querySelectorAll('button[data-mode]')]
  const measure=params.has('measure')
  const ms=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})
  const routes={
    main:'主线程执行 React、Wasm 布局和 CanvasKit 绘制。',
    commands:'Worker 把布局和移动指令交给主线程绘制。',
    bitmap:'Worker 绘制后，主线程接收并显示完整位图。',
    direct:'Worker 直接绘制可见画布，主线程接收提交回执。'
  }
  for(const b of tools){
    const row=get('rows').insertRow()
    row.dataset.row=b.dataset.mode
    const name=document.createElement('th')
    name.scope='row'
    name.textContent=b.textContent
    row.append(name)
    for(const field of ['move','p95'])for(const type of ['full','local']){
      const cell=row.insertCell()
      Object.assign(cell.dataset,{field,type})
    }
  }
  const workerSource=URL.createObjectURL(new Blob([library,'\nLab.worker()'],{type:'text/javascript'}))
  const stage=get('stage'),status=get('status')
  const overview=get('overview')
  const incremental=get('incremental')
  incremental.checked=!params.has('full')
  const outline=get('outline')
  outline.checked=!measure&&!params.has('plain')
  overview.checked=params.has('all')
  let mode=tools.some(b=>b.dataset.mode===params.get('mode'))?params.get('mode'):'direct'
  let close
  function display(){
    const all=overview.checked
    document.querySelector('.legend span:nth-child(2)').textContent=all?'全部可见':'初始可见 15 张'
    for(const b of tools)b.setAttribute('aria-pressed',b.dataset.mode===mode)
    for(const tr of document.querySelectorAll('[data-row]')){
      const route=tr.dataset.row
      tr.setAttribute('aria-current',route===mode)
      for(const td of tr.querySelectorAll('td')){
        const row=results?.[all?'all':'viewport']?.[route]?.[td.dataset.type]
        td.textContent=row?ms.format(row[td.dataset.field]):'—'
      }
    }
    get('report').textContent=reference?'参考实测 · '+reference:'参考实测'
    const sample=results?.[all?'all':'viewport']?.[mode]?.[incremental.checked?'local':'full']
    get('route').textContent=routes[mode]
    get('impact').textContent=sample?'按下 '+ms.format(sample.down)+' ms，松开 '+ms.format(sample.up)+
      ' ms。移动 16 步，网页主线程共用 '+ms.format(sample.mainTaskMoves)+' ms。':''
    for(const id of ['area','nodes','latency'])get(id).textContent='—'
    get('meter').firstChild.style.width='0'
  }
  function start(){
    close?.()
    display()
    get('retry').hidden=true
    get('backend').textContent='—'
    status.textContent='正在启动画布…'
    const el=document.createElement('canvas')
    el.width=1140
    el.height=740
    el.setAttribute('aria-label','纸间白板，可拖动卡片并从连接点拉线')
    stage.dataset.ready='false'
    const region=document.createElement('div')
    region.id='damage'
    region.hidden=true
    stage.replaceChildren(el,region)
    const width=overview.checked?4160:1140,height=overview.checked?1760:740
    const scale=Math.min(el.width/width,el.height/height)
    const ox=(el.width-width*scale)/2,oy=(el.height-height*scale)/2
    const trace=window.experiment={mode,incremental:incremental.checked,width,height,scale,ox,oy,inputs,events:[],sent:0,
      frames:0,patches:0,bitmaps:0,direct:0,coalesced:0}
    const listeners=new AbortController()
    const {signal}=listeners
    let host,worker,view,sink,closed=false,pointer,seq=0,busy=0,latest,last,started
    const timer=setTimeout(()=>fail('启动超时'),30000)
    close=()=>{
      if(closed)return
      closed=true
      clearTimeout(timer)
      listeners.abort()
      worker?.terminate()
      host?.dispose()
      view?.dispose()
    }
    function fail(e){
      if(closed)return
      close()
      trace.error=String(e)
      status.textContent='启动或绘制失败，'+String(e)
      stage.dataset.ready='false'
      get('retry').hidden=false
      console.error(e)
    }
    function dispatch(event,at){
      if(closed)return
      if(event.phase==='move'){busy=event.seq;started=at}
      if(worker)worker.postMessage(event)
      else host.dispatch(event)
    }
    function send(phase,x,y,at){
      const event={seq:++seq,phase,x,y}
      trace.sent++
      last=event
      if(measure)trace.events.push({...event,at})
      if(phase==='move'&&busy){
        if(latest)trace.coalesced++
        latest={event,at}
      }else{
        if(latest){trace.coalesced++;latest=null}
        dispatch(event,at)
      }
    }
    function receive(m){
      if(closed){m.bitmap?.close();return}
      try{
        if(m.type==='error')return fail(m.message)
        if(m.type==='handled'){
          if(busy===m.seq)busy=0
          if(latest){const e=latest;latest=null;dispatch(e.event,e.at)}
          return
        }
        const s=m.stats
        if(m.type==='commands'){
          const t=performance.now()
          s.paint=view.draw(m.frame,m.patch,m.capture)
          s.draw=performance.now()-t
          s.backend=view.backend
          if(m.frame)trace.frames++
          else trace.patches++
        }else if(m.type==='bitmap'){
          sink.transferFromImageBitmap(m.bitmap)
          trace.bitmaps++
        }else if(m.type==='submitted')trace.direct++
        else throw Error('Unknown submission')
        const now=performance.now()
        trace.last=s
        const e=trace.events[s.seq-1]
        if(e)Object.assign(e,{stats:s,elapsed:now-e.at})
        if(!measure&&s.patch){
          const [l,t,r,b]=s.paint.dirty||[0,0,el.width,el.height]
          const pct=100*(r-l)*(b-t)/(el.width*el.height)
          get('area').textContent=pct.toFixed(1)+'%'
          get('meter').firstChild.style.width=pct+'%'
          get('nodes').textContent=s.paint.painted+' / '+s.paint.total
          get('latency').textContent=(now-started).toFixed(1)+' ms'
          region.hidden=!outline.checked
          Object.assign(region.style,{left:100*l/el.width+'%',top:100*t/el.height+'%',
            width:100*(r-l)/el.width+'%',height:100*(b-t)/el.height+'%'})
        }else region.hidden=true
        if(stage.dataset.ready!=='true'){
          clearTimeout(timer)
          get('backend').textContent=s.backend
          stage.dataset.ready='true'
          status.textContent='已就绪 · 切换方式会重置白板'
        }
      }catch(e){fail(e)}
    }
    function input(e,phase){
      const at=performance.now()
      if(stage.dataset.ready!=='true')return
      if(phase==='down'){
        if(pointer!=null||!e.isPrimary||e.button!==0)return
        pointer=e.pointerId
        el.setPointerCapture(pointer)
      }else if(pointer!==e.pointerId)return
      if(e.cancelable)e.preventDefault()
      const r=el.getBoundingClientRect()
      const x=((e.clientX-r.left)*el.width/r.width-ox)/scale
      const y=((e.clientY-r.top)*el.height/r.height-oy)/scale
      if(phase==='up'||phase==='cancel')pointer=null
      send(phase,x,y,at)
    }
    function cancel(){
      if(pointer!=null){
        pointer=null
        send('cancel',last.x,last.y,performance.now())
      }
    }
    for(const phase of ['down','move','up','cancel'])
      el.addEventListener('pointer'+phase,e=>input(e,phase),{signal})
    el.addEventListener('lostpointercapture',cancel,{signal})
    window.addEventListener('blur',cancel,{signal})
    window.addEventListener('keydown',e=>{if(e.key==='Escape')cancel()},{signal})
    async function init(){
      const settings={width,height,software:params.has('cpu'),core,mode,incremental:trace.incremental}
      if(mode==='main'||mode==='commands'){
        if(!window.Lab){
          const script=document.createElement('script')
          script.textContent=library
          document.head.append(script)
          script.remove()
        }
        const target=el.transferControlToOffscreen()
        if(mode==='main'){
          const app=await Lab.boot({...settings,target,kit,logo},receive)
          if(closed)app.dispose()
          else host=app
          return
        }
        const draw=await Lab.painter(target,{...settings,kit,logo})
        if(closed){draw.dispose();return}
        view=draw
      }else{
        Object.assign(settings,{kit,logo})
        if(mode==='bitmap'){
          sink=el.getContext('bitmaprenderer')
          if(!sink)throw Error('缺少 bitmaprenderer')
        }else settings.target=el.transferControlToOffscreen()
      }
      worker=new Worker(workerSource)
      worker.onerror=e=>fail(e.message)
      worker.onmessage=e=>receive(e.data)
      worker.postMessage({type:'boot',options:settings},settings.target?[settings.target]:[])
    }
    init().catch(fail)
  }
  for(const b of tools)b.onclick=()=>{mode=b.dataset.mode;start()}
  get('retry').onclick=overview.onchange=incremental.onchange=start
  start()
})()
