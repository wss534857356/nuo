import type { Paragraph, ParagraphLine } from './host.ts'

export const PTX_LIMIT = 16384
export const Break = 1, Space = 2, Newline = 4, Glue = 8, Justify = 16
export type TextMetrics = { units:string[]; widths:number[]; flags:number[]; ellipsis:number }
export type LineOptions = {
  width:number; lineHeight:number; maxLines:number; wrap:boolean; ellipsis:boolean
  align:'left'|'center'|'right'|'justify'
  left:number; top:number
}

// The 32-byte header is filled per width. The immutable part is encoded once.
// String segmentation is shared JS policy. No strings cross the numeric ABI.
export function textPacket({units,widths,flags,ellipsis}:TextMetrics) {
  const count=units.length
  if(count>PTX_LIMIT || count!==widths.length || count!==flags.length) throw Error('Invalid PTX1 segment count')
  const bytes=new Uint8Array(32+8*count)
  const view=new DataView(bytes.buffer)
  view.setUint32(0,0x31585450,true)
  view.setUint32(4,count,true)
  view.setFloat32(20,ellipsis,true)
  for(let i=0;i<count;i++){
    view.setFloat32(32+i*8,widths[i],true)
    view.setUint32(36+i*8,flags[i],true)
  }
  return bytes
}

export function configureText(bytes:Uint8Array,options:LineOptions) {
  const {width,lineHeight,maxLines,wrap,ellipsis,align}=options
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  view.setFloat32(8,width,true)
  view.setFloat32(12,lineHeight,true)
  view.setUint32(16,maxLines,true)
  view.setUint32(24,Number(ellipsis)+2*Number(wrap),true)
  view.setUint32(28,{left:0,center:1,right:2,justify:3}[align],true)
}

export function readParagraph(metrics:TextMetrics,options:LineOptions,bytes:Uint8Array):Paragraph {
  const {units,widths,flags}=metrics
  const {lineHeight,left,top}=options
  const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const count=d.getUint32(0,true)
  if(!count || count>units.length+1 || 16+count*24>bytes.length) throw Error('Bad PTX1 line count')
  const lines:ParagraphLine[]=[]
  let previous=0
  for(let i=0;i<count;i++){
    const at=16+i*24
    const start=d.getUint32(at,true),end=d.getUint32(at+4,true)
    const width=d.getFloat32(at+8,true),x=d.getFloat32(at+12,true),extra=d.getFloat32(at+16,true)
    const append=d.getUint32(at+20,true)
    if(start<previous || end<start || end>units.length || append>1 ||
       ![width,x,extra].every(Number.isFinite) || width<0 || extra<0) throw Error('Bad PTX1 line')
    previous=end
    const line:ParagraphLine={
      text:units.slice(start,end).join('')+(append?'…':''),
      x:left+x,y:top+i*lineHeight,width:extra>0?options.width:width
    }
    // Keep each word intact. Only justified lines require separate positions.
    if(extra>0) {
      line.runs=[]
      let first=start,offset=0,cursor=0
      for(let j=start;j<end;j++){
        cursor+=widths[j]
        if(j===end-1 || flags[j]&Justify) {
          line.runs.push({text:units.slice(first,j+1).join(''),x:offset})
          cursor+=extra
          first=j+1
          offset=cursor
        }
      }
    }
    lines.push(line)
  }
  return {engine:'ptx1',lineHeight,truncated:!!d.getUint32(8,true),lines}
}
