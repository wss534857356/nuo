// Inject exactly the same driver into each engine. No playwright round trip per item.
export function installDriver() {
  const empty=new Int32Array(0)
  const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve))
  const calm=async()=>{await raf();await raf()}
  let sequence=0, pending=null, fatal=null, probe=null
  const channel=new MessageChannel()
  let next
  channel.port1.onmessage=()=>next()
  const task=()=>new Promise(resolve=>{next=resolve;channel.port2.postMessage(1)})
  window.phase=(key,value)=>{
    if(!probe)return
    probe[key]=performance.now()
    if(value!==undefined)probe[key+'N']=value
  }
  window.__benchError=msg=>{fatal=String(msg);if(pending)pending.reject(new Error(fatal))}
  window.__benchDone=seq=>{
    if(!pending || pending.seq!==seq)return window.__benchError('Wrong or duplicate ACK '+seq)
    const {resolve}=pending
    pending=null
    resolve(performance.now())
  }
  function packet(scene,frame){
    const {name,n}=scene
    if(name==='flex') return Int32Array.of(n,n,16,16,frame%4)
    const buffer=new Int32Array(n*5)
    const lines=name==='edges'
    const cols=Math.ceil(Math.sqrt(n*1.8))
    const rows=Math.ceil(n/cols)
    const w=Math.floor(992/cols), h=Math.floor(552/rows)
    const rw=Math.max(2,Math.floor(w*.61)),rh=Math.max(2,Math.floor(h*.62))
    for(let i=0;i<n;i++){
      const k=i*5
      const x=4+(i%cols)*w, y=40+Math.floor(i/cols)*h
      if(lines) {
        buffer[k]=x+1
        buffer[k+1]=y+2
        buffer[k+2]=x+w-2
        buffer[k+3]=y+((frame+i)%2?h-1:2)
        buffer[k+4]=0
      }else{
        const moving=name==='animation'
        buffer[k]=x+(moving?(i+frame)%4:0)
        buffer[k+1]=y+(moving?(i*7+frame)%4:0)
        buffer[k+2]=rw
        buffer[k+3]=rh
        buffer[k+4]=i%3
      }
    }
    if(name==='drag'){
      const k=(n-1)*5
      buffer[k]=Math.round(480+375*Math.sin(frame*Math.PI/28))
      buffer[k+1]=Math.round(14+10*Math.cos(frame*Math.PI/28))
      buffer[k+2]=buffer[k+3]=13
      buffer[k+4]=3
    }
    if(name==='update' && frame%2){
      // Deterministic sample without replacement. Coprime with all tested Ns.
      for(let k=0;k<n/100;k++)buffer[(k*7919%n)*5+4]=3
    }
    return buffer
  }
  let current, packets
  function frameData(index){
    const {name}=current
    if(name==='mount'||name==='flex'||name==='memory') return index%2===0 ? packets[0] : empty
    return packets[index%packets.length]
  }
  async function send(data,record=false){
    if(pending||fatal)throw Error(fatal||'overlap')
    const seq=++sequence
    const complete=new Promise((resolve,reject)=>{pending={seq,resolve,reject}})
    const ms=setTimeout(()=>window.__benchError('render timeout '+seq),20000)
    const begin=performance.now()
    probe=record?{}:null
    window.renderBench(seq,current.kind,current.name==='flex'?current.n:0,data)
    const [ack,frame]=await Promise.all([complete,raf()])
    const observed=performance.now()
    clearTimeout(ms)
    const detail=probe
    probe=null
    // Leave the scheduler's frame callback before asking for another frame.
    await task()
    return {begin,frame,observed,ack:ack-begin,gate:observed-begin,detail}
  }
  window.setupCase=async(config,warm)=>{
    current=config
    // Prepare input outside the measurement interval, including the entire
    // trajectory. Alternate between two independent arrays for the 1% update.
    const size={mount:1,memory:1,flex:1,edges:2,drag:56,update:2,animation:4}[config.name]
    packets=Array.from({length:size},(_,i)=>packet(config,i))
    await send(empty)
    await send(packets[0])
    await calm()
    if(warm){
      for(let i=0;i<warm;i++)await send(frameData(i+1))
      await send(packets[0])
      if(['mount','memory','flex'].includes(current.name)) await send(empty)
      await calm()
    }
  }
  window.preview=async frame=>{
    await send(frame<0?empty:packets[frame%packets.length])
    await calm()
  }
  window.timeCase=async(steps,record)=>{
    const samples=[]
    const paired=['mount','memory','flex'].includes(current.name)
    const fence=await raf()
    const opened=performance.now()
    await task()
    let previous=fence, completed=opened
    for(let i=0;i<(paired?steps*2:steps);i++){
      const data=frameData(paired?i:i+1)
      const sample=await send(data,record)
      samples.push({...sample,rafInterval:sample.frame-previous,interval:sample.observed-completed,empty:!data.length})
      completed=sample.observed
      previous=sample.frame
    }
    return { samples, elapsed:completed-opened }
  }
  window.probePixels=which=>{
    const data=packets[which%packets.length]
    const n=data.length/5
    const points=[[0,0,4]]
    for(let i=0;i<n;i+=Math.max(1,Math.floor(n/100))){
      const [x,y,w,h,c]=data.subarray(5*i,5*i+5)
      if(current.name==='edges')points.push([Math.floor((x+w)/2),Math.floor((y+h)/2),0])
      else points.push([x+(w>>1),y+(h>>1),c])
    }
    if(current.name==='drag')points.push([data[data.length-5]+6,data[data.length-4]+6,3])
    if(current.name==='update')for(let k=0;k<n/100;k++){
      const offset=(k*7919%n)*5
      points.push([data[offset]+(data[offset+2]>>1),data[offset+1]+(data[offset+3]>>1),data[offset+4]])
    }
    if(current.name==='flex'){
      const d=current.n
      points.push([d,d,0],[d+15,d+15,0],[d-1,d,4],[d,d-1,4],[d+16,d+16,4])
    }
    return points
  }
}
