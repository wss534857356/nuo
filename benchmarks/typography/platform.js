// This shim belongs only to the isolated Windows benchmark process.
// Pretext sees its normal synchronous measureText API; each miss really crosses V8/WPF.
export const nativeHost=globalThis.native
export const isWindows=!!nativeHost
export const font=size=>'400 '+size+'px "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif'
const counts={measureCalls:0,strings:0,graphemeCalls:0,textCalls:0}
export const counters=()=>({...counts})
export function resetCounts(){for (const k of Object.keys(counts)) counts[k]=0}

function measureNative(texts,size,weight) {
  counts.measureCalls++
  counts.strings+=texts.length
  return JSON.parse(nativeHost.MeasureRuns(JSON.stringify(texts),size,weight))
}
if(isWindows){
  globalThis.atob??=s=>nativeHost.BenchBase64(s)
  globalThis.OffscreenCanvas=class {
    getContext(type){
      if(type!=='2d') return null
      return {
        font:font(16),lang:'zh-CN',
        measureText(text){
          const m=/^(?:(\d+) )?([\d.]+)px /.exec(this.font)
          if(!m) throw Error('Unsupported native measurement font '+this.font)
          const width=measureNative([text],Number(m[2]),Number(m[1]||400))[0]
          return {width}
        }
      }
    }
  }
}

export const now=isWindows ? ()=>nativeHost.BenchNow() : ()=>performance.now()
let ctx,segmenter
export function makeHost(core) {
  if(!isWindows){
    ctx??=document.createElement('canvas').getContext('2d')
    segmenter??=new Intl.Segmenter('zh-CN',{granularity:'grapheme'})
  }
  return {
    core:{text(input,output){
      counts.textCalls++
      return isWindows?nativeHost.TextLayout(input,output):core.text(input,output)
    }},
    measureRuns(texts,size,weight){
      if(isWindows) return measureNative(texts,size,weight)
      counts.measureCalls++
      counts.strings+=texts.length
      ctx.font=font(size)
      return texts.map(s=>ctx.measureText(s).width)
    },
    graphemes(text){
      counts.graphemeCalls++
      return isWindows?JSON.parse(nativeHost.Graphemes(text)):Array.from(segmenter.segment(text),s=>s.segment)
    }
  }
}
