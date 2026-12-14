import type { TextProps } from '@paper/components'
import type { Host, Paragraph, Widget } from '@paper/protocol/host'
import { Break, Space, Newline, Glue, Justify, PTX_LIMIT, configureText, readParagraph,
  textPacket, type TextMetrics, type LineOptions } from '@paper/protocol'

// The host segments extended graphemes and measures glyphs. Word boundaries
// and legal line-break hints are shared by both hosts. This deliberately
// implements a small LTR text policy, not the full Unicode line break tables.
const east=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\p{Regional_Indicator}]/u
const opening='（【「『《〈〔［｛“‘([{'
const closing='：；。，、！？）》】」』〉〕］｝”’…％,.!?:;%)]}'
const glue=/[\u00a0\u202f\u2060\ufeff]/
function breakFlags(units:string[],i:number) {
  const c=units[i],next=units[i+1]
  if(c==='\n') return Newline
  if(c===' ') return Space|Break|Justify
  if(!next || next==='\n' || next===' ') return 0
  if(opening.includes(c) || closing.includes(next) || glue.test(c) || glue.test(next)) return Glue
  if(east.test(c) || east.test(next) || opening.includes(next) || '，。！？、；：'.includes(c))
    return Break|Justify
  if(c==='-' || c==='/' || c==='\u200b') return Break
  return 0
}

export type Prepared = {
  natural:number
  fit(options:LineOptions):Paragraph
}
type Cached=Prepared & {layouts:Map<string,Paragraph>}
type Cache={epoch:number; size:number; paragraphs:Map<string,Cached>}
type Analyze=(host:Host,source:string,fontSize:number,weight:number)=>Prepared

function analyzePTX(host:Host,source:string,fontSize:number,weight:number):Prepared {
  if(!host.graphemes || !host.measureRuns || !host.core.text) throw Error('Paragraphs require a PTX1 host')
  const units=host.graphemes(source)
  if(units.length>PTX_LIMIT) throw Error('A paragraph supports at most '+PTX_LIMIT+' graphemes')
  const flags=units.map((_,i)=>breakFlags(units,i))
  const measure=new Set<string>(['…'])
  const words:{start:number;end:number;text:string}[]=[]
  for(let start=0;start<units.length;){
    if(flags[start]&Newline) {start++;continue}
    let end=start+1
    while(end<units.length && !(flags[end-1]&Break) && !(flags[end]&(Space|Newline))) end++
    const word=units.slice(start,end).join('')
    words.push({start,end,text:word})
    measure.add(word)
    for(let i=start;i<end;i++) measure.add(units[i])
    start=end
  }
  // One call per paragraph across the V8/WPF bridge, including the emergency
  // split metrics for long words. Ordinary line fits use whole-run advances.
  const samples=Array.from(measure)
  const advances=host.measureRuns(samples,fontSize,weight)
  if(advances.length!==samples.length || advances.some(w=>!Number.isFinite(w)||w<0))
    throw Error('Invalid paragraph measurements')
  const lookup=new Map(samples.map((s,i)=>[s,advances[i]]))
  const widths=units.map(s=>lookup.get(s)??0)
  for(const {start,end,text} of words){
    if(end-start<2) continue
    const total=lookup.get(text)!
    let sum=0
    for(let i=start;i<end;i++) sum+=widths[i]
    // Preserve the measured word width including kerning. Within-word
    // breaks use proportional grapheme advances, an approximation for ligatures.
    if(sum>0) for(let i=start;i<end;i++) widths[i]*=total/sum
    else widths[start]=total
  }
  let width=0,natural=0
  for(let i=0;i<units.length;i++){
    width=flags[i]&Newline?0:width+widths[i]
    if(width>natural) natural=width
  }
  const metrics:TextMetrics={units,widths,flags,ellipsis:lookup.get('…')!}
  const input=textPacket(metrics)
  return {natural:Math.ceil(natural),fit(options){
    configureText(input,options)
    const bytes=new Uint8Array(16+24*(units.length+1))
    const code=host.core.text!(input,bytes)
    if(code) throw Error('PTX1 paragraph rejected (status '+code+')')
    return readParagraph(metrics,options,bytes)
  }}
}

function prepared(cache:Cache,analyze:Analyze,host:Host,raw:string,fontSize:number,weight:number) {
  const source=raw.replace(/\r\n?|[\u2028\u2029]/g,'\n').replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/^ +| +$/g,'')
  const key=fontSize+'/'+weight+'/'+source
  const hit=cache.paragraphs.get(key)
  if(hit){
    cache.paragraphs.delete(key)
    cache.paragraphs.set(key,hit)
    return hit
  }
  const entry:Cached={...analyze(host,source,fontSize,weight),layouts:new Map()}
  // Bound both entry count and total key length. Retain only recent widths.
  if(key.length<=65536){
    while(cache.paragraphs.size>=128 || cache.size+key.length>65536){
      const oldest=cache.paragraphs.keys().next().value!
      cache.size-=oldest.length
      cache.paragraphs.delete(oldest)
    }
    cache.paragraphs.set(key,entry)
    cache.size+=key.length
  }
  return entry
}

// A factory per backend keeps the PTX1 and Pretext caches isolated while
// retaining identical sizing, validation and eviction semantics.
export function paragraphEngine(analyze:Analyze,invalidate?:(host:Host)=>void) {
  const caches=new WeakMap<Host,Cache>()
  return (host:Host,widget:Widget,props:Partial<TextProps>,padding:readonly number[])=>{
    const epoch=host.textEpoch?.()??0
    let cache=caches.get(host)
    if(!cache || epoch!==cache.epoch) {
      invalidate?.(host)
      cache={epoch,size:0,paragraphs:new Map()}
      caches.set(host,cache)
    }
    return prepareLayout(cache,analyze,host,widget,props,padding)
  }
}

// Kept as the explicit PTX1 entry used by the A/B and corpus benchmarks.
export const paragraphFor=paragraphEngine(analyzePTX)

function prepareLayout(cache:Cache,analyze:Analyze,host:Host,widget:Widget,props:Partial<TextProps>,padding:readonly number[]) {
  const {wrap=true,overflow='clip',textAlign='left',fontSize=16,weight=400}=props
  const lineHeight=props.lineHeight??Math.ceil(fontSize*1.3)
  const maxLines=props.maxLines??0
  if(!Number.isFinite(lineHeight) || lineHeight<=0 || !Number.isFinite(fontSize) || fontSize<=0 ||
     typeof wrap!=='boolean' || !['clip','ellipsis'].includes(overflow) ||
     !['left','center','right','justify'].includes(textAlign) ||
     (props.maxLines!==undefined && (!Number.isInteger(maxLines) || maxLines<1 || maxLines>PTX_LIMIT+1)))
    throw Error('Invalid paragraph style')
  const p=prepared(cache,analyze,host,widget.text??'',fontSize,weight)
  const [top,right,bottom,left]=padding
  return {
    naturalWidth:p.natural,
    lineHeight,
    layout(assignedWidth:number,assignedHeight?:number):Paragraph {
      const width=Math.max(0,assignedWidth-left-right)
      // Only the final PUI1 height accounts for flex and min/max clamps.
      const fit=overflow==='ellipsis' && assignedHeight!==undefined
        ? Math.max(1,Math.floor((assignedHeight-top-bottom+1e-4)/lineHeight)) : 0
      const lines=fit?Math.min(fit,maxLines||PTX_LIMIT+1):maxLines
      const opts:LineOptions={width,lineHeight,maxLines:lines,wrap,ellipsis:overflow==='ellipsis',align:textAlign,left,top}
      const key=JSON.stringify(opts)
      const prior=p.layouts.get(key)
      if(prior) return prior
      const result=p.fit(opts)
      if(p.layouts.size>=4) p.layouts.delete(p.layouts.keys().next().value!)
      p.layouts.set(key,result)
      return result
    }
  }
}
