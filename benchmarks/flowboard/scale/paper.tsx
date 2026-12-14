import {mountRenderer} from '@paper/renderer'
import {Stack, Row, Column, Path, Rect, SceneView, Window} from '@paper/components'
import {createWebHost} from '@paper/platform-web'
import {colors, linePath} from './format.ts'

function scene(kind:number,depth:number,v:Int32Array){
  if(!v.length) return null
  if(kind===1) return <Path d={linePath(v)} width={1000} height={600} color={colors[0]} strokeWidth={2}/>
  if(kind===2) {
    let child=<Stack width={16} height={16} background={colors[v[4]]}/>
    for(let i=depth-1;i>=0;--i){
      const Flex=i%2?Column:Row
      child=<Flex padding={[1,0,0,1]}>{child}</Flex>
    }
    return child
  }
  const children=[]
  for(let i=0;i<v.length;i+=5){
    const x=v[i], y=v[i+1], w=v[i+2], h=v[i+3], c=colors[v[i+4]]
    children.push(kind===3?
      <Rect key={i} id={1+i/5} x={x} y={y} width={w} height={h} fill={c}/>:
      <Stack key={i} absolute left={x} top={y} width={w} height={h} background={c}/>)
  }
  return kind===3?<SceneView width={1000} height={600} viewBox={[0,0,1000,600]}>{children}</SceneView>:children
}

async function start() {
  const host = await createWebHost(()=>{},{id:'micro',title:'micro',width:1000,height:600,minWidth:1,minHeight:1})
  let waiting=0, raster=false
  const render=host.render, prepare=host.preparePresent
  host.report=message=>globalThis.__benchError?.(String(message))
  const done=()=>{
    const seq=waiting
    waiting=0
    if(PROBE)globalThis.phase('done')
    globalThis.__benchDone(seq)
  }
  host.render=(frame)=>{
    if(PROBE)globalThis.phase('render',frame.nodes.length)
    render(frame)
    if(PROBE)globalThis.phase('renderEnd')
  }
  host.preparePresent=(token,data)=>{
    if(PROBE)globalThis.phase('prepare',data.bytes.length)
    const complete=(swap:()=>void)=>()=>{
      if(PROBE)globalThis.phase('raster')
      swap()
      if(PROBE)globalThis.phase('rasterEnd')
      if(raster) queueMicrotask(done)
    }
    const r=prepare!(token,data)
    return typeof r==='function'?complete(r):r.then(complete)
  }
  const ui=mountRenderer(host)
  globalThis.renderBench=(seq,kind,depth,data)=>{
    if(waiting) throw Error('No overlapping commits')
    waiting=seq
    raster=kind===3&&data.length>0
    if(PROBE)globalThis.phase('start')
    ui.event(()=>ui.render(<Window title="micro" background="#ffffff" align="start">{scene(kind,depth,data)}</Window>))
    if(!raster) done()
  }
}
start().catch(error=>{console.error(error);globalThis.setupError=String(error)})
