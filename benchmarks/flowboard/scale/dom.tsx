import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {View} from 'react-native-web'
import { colors, linePath } from './format.ts'

function scene(kind:number,depth:number,v:Int32Array){
  if(!v.length) return null
  if(kind===1){
    return <svg width="1000" height="600"><path d={linePath(v)} stroke={colors[0]} strokeWidth="2" fill="none" strokeLinecap="round"/></svg>
  }
  if(kind===2) {
    const style={width:16,height:16,backgroundColor:colors[v[4]]}
    let child=IS_RNW?<View style={style}/>:<div style={style}/>
    for(let i=depth-1;i>=0;i--){
      const style={display:'flex',flexDirection:i%2?'column':'row',alignItems:'flex-start',paddingLeft:1,paddingTop:1}
      child=IS_RNW?<View style={style}>{child}</View>:<div style={style}>{child}</div>
    }
    return child
  }
  const children=[]
  for(let i=0;i<v.length;i+=5){
    const style={position:'absolute', left:v[i],top:v[i+1],width:v[i+2],height:v[i+3],backgroundColor:colors[v[i+4]]}
    children.push(IS_RNW?<View key={i} style={style}/>:<div key={i} style={style}/>)
  }
  return children
}
const root=createRoot(document.getElementById('app')!)
globalThis.renderBench=(seq,kind,depth,data)=>{
  flushSync(()=>root.render(scene(kind,depth,data)))
  globalThis.__benchDone(seq)
}
