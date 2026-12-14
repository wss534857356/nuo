// Injected into the Windows host bundle only. The app's global object keeps
// its original shape; these are lexical imports for Pretext's free identifiers.
// Only the synchronous measurement subset of the Canvas API is implemented.
class MeasurementContext {
  lang='zh-CN'
  private shorthand='10px sans-serif'
  private size=10
  private weight=400

  get font() { return this.shorthand }
  set font(value:string) {
    // Pretext tests the font setter with e.g. "1px serif". As in Canvas, an
    // unsupported shorthand leaves the previous font unchanged. Actual glyph
    // selection uses the same fixed WPF fallback family as ParagraphView.
    const m=/^(?:(normal|bold|\d{1,4})\s+)?((?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)px\s+\S/i.exec(value.trim())
    if(!m) return
    const size=Number(m[2])
    const prefix=m[1]?.toLowerCase()
    const weight=prefix==='bold'?700:!prefix || prefix==='normal'?400:Number(prefix)
    if(!Number.isFinite(size) || size<=0 || weight<1 || weight>1000) return
    this.shorthand=value
    this.size=size
    this.weight=weight
  }

  measureText(text:string) {
    const answer=globalThis.native.MeasureRuns(JSON.stringify([String(text)]),this.size,this.weight)
    const width:number=JSON.parse(answer)[0]
    if(!Number.isFinite(width) || width<0) throw Error('Invalid WPF text advance')
    return {width}
  }
}

export class OffscreenCanvas {
  private readonly context=new MeasurementContext()
  constructor(readonly width:number,readonly height:number) {}
  getContext(kind:string) { return kind==='2d'?this.context:null }
}

// The Unicode tables in Pretext are binary strings. This small decoder keeps
// them in V8 and also works in ClearScript versions without Uint8Array.fromBase64.
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
export function atob(value:string):string {
  let input=String(value).replace(/[\t\n\f\r ]/g,'')
  if(input.length%4===0) input=input.replace(/={1,2}$/,'')
  if(input.length%4===1) throw Error('Invalid base64 length')
  let buffer=0,bits=0,result=''
  for(let i=0;i<input.length;i++) {
    const digit=alphabet.indexOf(input[i])
    if(digit<0) throw Error('Invalid base64 character')
    buffer=(buffer<<6)|digit
    bits+=6
    if(bits>=8) {
      bits-=8
      result+=String.fromCharCode((buffer>>>bits)&255)
    }
  }
  return result
}
