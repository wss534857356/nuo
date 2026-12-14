import { font,isWindows,nativeHost,makeHost } from './platform.js'
import { prepareWithSegments,layoutWithLines,layout,measureNaturalWidth,setLocale,clearCache } from '@chenglou/pretext'
import { prepareRichInline,walkRichInlineLineRanges,materializeRichInlineLineRange } from '@chenglou/pretext/rich-inline'
import { compileLines } from './port/index.js'
import { paragraphFor } from '../../runtime/packages/renderer/paragraph.ts'
import { fromWasm } from '../../runtime/packages/core/wasm.ts'

setLocale('zh-CN')
let core,port
export const engines=['ptx1','pretext','wasm']
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
export function installWeb(scene,compiled){
  core=fromWasm(bytes(scene))
  port=new WebAssembly.Instance(new WebAssembly.Module(bytes(compiled))).exports
  return {portLinearBytes:port.memory.buffer.byteLength}
}

// Pretext supplies lines. Ellipsis is a separate Nuo policy shared by both
// Pretext paths. Keep whole graphemes and measure the final suffix as painted.
function ellipsize(host,line,width,size){
  const units=host.graphemes(line.text)
  const measure=n=>host.measureRuns([units.slice(0,n).join('').trimEnd()+'…'],size,400)[0]
  let lo=0,hi=units.length
  if(measure(0)>width) return {text:'',width:0}
  while(lo<hi){
    const mid=(lo+hi+1)>>>1
    if(measure(mid)<=width) lo=mid
    else hi=mid-1
  }
  return {text:units.slice(0,lo).join('').trimEnd()+'…',width:measure(lo)}
}

export function createEngine(which){
  if(!engines.includes(which)) throw Error('Unknown engine '+which)
  const host=makeHost(core)
  const cache=new Map()
  let keyBytes=0
  const bridge=isWindows?nativeHost:port
  const counters={compiled:0,fallback:0}
  const legacy=which==='ptx1'
  const compiled=which==='wasm'
  const invalidate=()=>{
    for(const item of cache.values()) item.dispose()
    cache.clear()
    keyBytes=0
    if(!legacy) clearCache()
  }
  function prepare({text,fontSize=16,lineHeight=21,maxLines=0}){
    if(legacy){
      const paragraph=paragraphFor(host,{text},{fontSize,weight:400,lineHeight,wrap:true,
        maxLines:maxLines||undefined,overflow:maxLines?'ellipsis':'clip'},[0,0,0,0])
      return {path:isWindows?'PTX1 / DLL':'PTX1 / Wasm',...paragraph}
    }
    const source=text.replace(/\r\n?|[\u2028\u2029]/g,'\n').replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/^ +| +$/g,'')
    const key=fontSize+'/400/'+source
    let entry=cache.get(key)
    if(entry){
      cache.delete(key)
      cache.set(key,entry)
    }else{
      // Normalize hard breaks identically for both Pretext engines. The
      // original handles/width arrays are passed unchanged into the port.
      const blocks=source.split('\n').map(text=>{
        const handle=prepareWithSegments(text,font(fontSize))
        const walk=compiled?compileLines(handle,bridge):null
        if(compiled) counters[walk?'compiled':'fallback']++
        return {handle,walk}
      })
      const fallback=blocks.some(b=>!b.walk)
      const path=!compiled?'Pretext JS':fallback?'Pretext JS 回退':isWindows?'C++ / DLL':'C++ / Wasm'
      let naturalWidth=0
      for(const {handle} of blocks) naturalWidth=Math.max(naturalWidth,Math.ceil(measureNaturalWidth(handle)))
      entry={blocks,path,naturalWidth,layouts:new Map(),dispose(){for(const b of blocks)b.walk?.dispose()}}
      while(cache.size>=128 || cache.size && keyBytes+key.length>65536){
        const oldest=cache.keys().next().value
        cache.get(oldest).dispose()
        cache.delete(oldest)
        keyBytes-=oldest.length
      }
      cache.set(key,entry)
      keyBytes+=key.length
    }
    const {blocks,path,naturalWidth,layouts}=entry
    return {path,naturalWidth,count(width){
      if(blocks.length!==1) throw Error('Count trial requires one block')
      const {handle,walk}=blocks[0]
      return walk?walk.count(width):layout(handle,width,lineHeight).lineCount
    },layout(width){
      const k=JSON.stringify({width,lineHeight,maxLines,wrap:true,ellipsis:!!maxLines,align:'left',left:0,top:0})
      const prior=layouts.get(k)
      if(prior)return prior
      const lines=[]
      let truncated=false
      for(const {handle,walk} of blocks){
        const rows=walk?walk(width):layoutWithLines(handle,width,lineHeight).lines
        if(rows.length===0) lines.push({text:'',width:0,x:0,y:lines.length*lineHeight})
        for(const row of rows){
          const text=row.text.trimEnd()
          if(row.width>width+1/64)truncated=true
          lines.push({text,width:row.width,x:0,y:lines.length*lineHeight})
        }
      }
      if(maxLines && lines.length>maxLines){
        lines.length=maxLines
        const line=lines[lines.length-1]
        Object.assign(line,ellipsize(host,line,width,fontSize))
        truncated=true
      }
      const result={lines,lineHeight,truncated}
      if(layouts.size>=4)layouts.delete(layouts.keys().next().value)
      layouts.set(k,result)
      return result
    }}
  }
  return {prepare,counters,dispose:invalidate}
}

export function prepareRich(){
  const items=Array.from({length:12},(_,i)=>[
    {text:'图层 '+(i+1)+' · ',font:font(16)},
    {text:'Paper ',font:font(18)}, // Fixed rich-text sample from the recorded run.
    {text:'测量与断行 ',font:font(16)},
    {width:18}
  ]).flat()
  const handle=prepareRichInline(items)
  return width=>{
    const lines=[]
    walkRichInlineLineRanges(handle,width,r=>lines.push(materializeRichInlineLineRange(handle,r)))
    return lines
  }
}
