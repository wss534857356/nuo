import {
  layoutNextLineRange, materializeLineRange, measureNaturalWidth, prepareWithSegments, setLocale,
  type LayoutCursor, type LayoutLineRange, type PreparedTextWithSegments
} from '@chenglou/pretext'
import type { Host, Paragraph, ParagraphLine } from '@paper/protocol/host'
import type { LineOptions } from '@paper/protocol'
import { paragraphEngine, type Prepared } from './paragraph.ts'

type Block = PreparedTextWithSegments
const trim = (s:string)=>s.replace(/ +$/u,'')
const east = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}]/u

// Use only public segment boundaries. A closing mark stays with its word.
// Do not split ligatures, partial words or bidirectional runs into positioned spans.
function justify(block:Block, range:LayoutLineRange, line:ParagraphLine, width:number) {
  if(range.start.graphemeIndex || range.end.graphemeIndex || line.width>=width ||
     /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(line.text)) return
  let end=range.end.segmentIndex
  while(end>range.start.segmentIndex && block.kinds[end-1]==='space') end--
  const runs:{x:number;text:string}[]=[]
  let part='',advance=0,offset=0
  for(let i=range.start.segmentIndex;i<end;i++){
    const kind=block.kinds[i],s=block.segments[i]
    if(kind!=='text' && kind!=='space') return
    part+=s
    advance+=block.widths[i]
    if(i+1===end || kind==='space' ||
       (block.kinds[i+1]!=='space' && (east.test(s)||east.test(block.segments[i+1])))){
      runs.push({x:offset,text:part})
      offset=advance
      part=''
    }
  }
  if(runs.length<2 || runs.map(r=>r.text).join('')!==line.text || advance>=width) return
  const extra=(width-advance)/(runs.length-1)
  runs.forEach((r,i)=>{r.x+=i*extra})
  line.runs=runs
  line.width=width
}

// Truncate only the final visible line. Measure the prefix and suffix together
// so the host can shape the last glyph, including kerning, in context.
function clip(host:Host,text:string,size:number,weight:number,width:number,ellipsis:boolean) {
  if(!host.graphemes || !host.measureRuns) throw Error('Text clipping requires host font metrics')
  const units=host.graphemes(text)
  const suffix=ellipsis?'…':''
  const fit=(n:number)=>{
    const candidate=trim(units.slice(0,n).join(''))+suffix
    const measured=candidate?host.measureRuns!([candidate],size,weight)[0]:0
    if(!Number.isFinite(measured) || measured<0) throw Error('Invalid text width')
    return {text:candidate,width:measured}
  }
  let best=fit(0)
  if(best.width>width)return {text:'',width:0}
  let lo=0,hi=units.length
  while(lo<hi){
    const mid=Math.ceil((lo+hi)/2)
    const candidate=fit(mid)
    if(candidate.width<=width){best=candidate;lo=mid}
    else hi=mid-1
  }
  return best
}

function analyze(host:Host,source:string,size:number,weight:number):Prepared {
  const font=weight+' '+size+'px '+(host.fontFamily?.()??'"Segoe UI","Microsoft YaHei UI",sans-serif')
  // An explicit break creates a new Paper line even at EOF. The default
  // Pretext white-space mode would otherwise collapse it into a space.
  const blocks=source.split('\n').map(s=>prepareWithSegments(s,font))
  let natural=0
  for(const block of blocks)natural=Math.max(natural,measureNaturalWidth(block))

  function fit(opts:LineOptions):Paragraph {
    const {width,lineHeight,align,wrap,maxLines,ellipsis,left,top}=opts
    const lines:ParagraphLine[]=[]
    let truncated=false
    for(let index=0;index<blocks.length;index++){
      const block=blocks[index]
      const limit=wrap?width:Infinity
      let range=layoutNextLineRange(block,limit)
      do {
        // One range of lookahead decides soft-vs-hard break and truncation
        // without materializing the hidden portion of a clamped paragraph.
        const cursor:LayoutCursor|undefined=range?.end
        const next=cursor?layoutNextLineRange(block,limit,cursor):null
        const last=maxLines>0 && lines.length+1===maxLines
        const more=last && (!!next || index+1<blocks.length)
        const row=range?materializeLineRange(block,range):null
        let text=row?trim(row.text):''
        let advance=row?.width??0
        const over=advance>width+(width>0?1/64:0)
        if(over || more) truncated=true
        if((more && ellipsis) || (over && (!wrap || last))){
          // The hyphen at a discretionary break is added by Pretext.
          if(ellipsis && cursor && !cursor.graphemeIndex &&
             block.kinds[cursor.segmentIndex-1]==='soft-hyphen' && text.endsWith('-')) text=text.slice(0,-1)
          const result=clip(host,text,size,weight,width,ellipsis)
          text=result.text
          advance=result.width
        }
        const space=Math.max(0,width-advance)
        const line:ParagraphLine={text,width:advance,y:top+lines.length*lineHeight,
          x:left+(align==='center'?space/2:align==='right'?space:0)}
        if(range && next && !last && align==='justify')justify(block,range,line,width)
        lines.push(line)
        if(last) return {engine:'pretext',lineHeight,lines,truncated}
        range=next
      }while(range)
    }
    return {engine:'pretext',lineHeight,lines,truncated}
  }
  return {natural:Math.min(1_000_000,Math.ceil(natural)),fit}
}

// setLocale also invalidates the upstream measurement caches. The factory
// drops Paper's per-host prepared blocks and width cache at the same epoch.
export const pretextParagraph=paragraphEngine(analyze,host=>{
  setLocale(host.textLocale?.()||'zh-CN')
})
