// Standalone browser module entry. The build embeds the exact tested Wasm.
// Pretext's JS preparation and materializer are retained, including fallback.
import { prepareWithSegments, layout, layoutWithLines, clearCache } from '@chenglou/pretext'
import { compileLines, resetBridge } from './index.js'

export function createPretextWasm(){
  const bytes=Uint8Array.from(atob(__PRETEXT_WASM__),c=>c.charCodeAt(0))
  const bridge=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
  let closed=false
  function prepare(text,font,options){
    if(closed)throw Error('Text engine disposed')
    const prepared=prepareWithSegments(text,font,options)
    const walk=compileLines(prepared,bridge)
    let alive=true
    const guard=()=>{if(!alive||closed)throw Error('Paragraph disposed')}
    return {
      engine:walk?'wasm':'js',
      layout(width,lineHeight){
        guard()
        if(!walk)return layout(prepared,width,lineHeight)
        const lineCount=walk.count(width)
        return {lineCount,height:lineCount*lineHeight}
      },
      layoutWithLines(width,lineHeight){
        guard()
        if(!walk)return layoutWithLines(prepared,width,lineHeight)
        const lines=walk(width)
        return {lines,lineCount:lines.length,height:lineHeight*lines.length}
      },
      dispose(){if(alive && !closed)walk?.dispose();alive=false}
    }
  }
  return {
    prepare,clearCache,
    dispose(){if(!closed)resetBridge(bridge);closed=true},
    get linearBytes(){return bridge.memory.buffer.byteLength}
  }
}
