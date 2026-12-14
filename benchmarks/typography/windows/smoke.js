// Small correctness-only suite. No network, no benchmark workloads.
globalThis.runSuite=config=>{
  function check(test,why) { if(!test) throw Error(why) }
  const hasIntl=typeof Intl
  const hasSegmenter=hasIntl==='object'?typeof Intl.Segmenter:'undefined'
  const globals={Intl:hasIntl,Segmenter:hasSegmenter,atob:typeof atob,
    window:typeof window,document:typeof document,navigator:typeof navigator}
  check([globals.window,globals.document,globals.navigator].every(g=>g==='undefined'),'Unexpected browser global')
  check(atob('AID//g==')==='\x00\x80\xff\xfe','base64 decoding')
  const before=JSON.parse(native.BenchMemory())
  const segments=JSON.parse(native.Graphemes('A\u0301🧑🏽‍💻🇭🇰中'))
  check(segments.length===4,'grapheme segmentation')
  const widths=JSON.parse(native.MeasureRuns(JSON.stringify(['项目进度','75% · React','19.3.1','a','a ']),16,400))
  check(widths[0]>0 && widths[1]%1!==0 && widths[3]<widths[4],'WPF fractional advances')
  const bytes=new Uint8Array(32+8*3), result=new Uint8Array(16+24*4)
  const view=new DataView(bytes.buffer)
  view.setUint32(0,0x31585450,true)
  view.setUint32(4,3,true)
  view.setFloat32(8,22,true)
  view.setFloat32(12,21,true)
  view.setUint32(24,2,true)
  for(let i=0;i<3;i++){
    view.setFloat32(32+i*8,10,true)
    view.setUint32(36+i*8,1,true)
  }
  check(native.TextLayout(bytes,result)===0 && new DataView(result.buffer).getUint32(0,true)===2,'PTX1')
  let dll
  if(config.port) {
    const packet=new Uint8Array(80).subarray(3,75)
    const dv=new DataView(packet.buffer,packet.byteOffset,packet.byteLength)
    dv.setUint32(0,0x31425450,true)
    dv.setUint32(4,1,true)
    dv.setFloat64(16,.005,true)
    dv.setFloat64(40,8,true)
    check(native.PretextPrepare(packet.subarray(0,71))===0,'short packet')
    const h=native.PretextPrepare(packet)
    check(h>0,'PTB1 prepare failed')
    check(native.PretextCount(h,50)===1,'PTB1 count failed')
    const raw=new Uint8Array(30).fill(127),lines=raw.subarray(2,26)
    check(native.PretextWalk(h,50,lines.subarray(0,23))===-2,'short output not rejected')
    check(native.PretextWalk(h,50,lines)===1,'PTB1 walk failed')
    const row=new DataView(lines.buffer,lines.byteOffset,lines.length)
    dll=[row.getFloat64(0,true),...[8,12,16,20].map(k=>row.getUint32(k,true))]
    check(dll.join(',')==='8,0,0,1,0' && raw[1]===127 && raw[26]===127,'unexpected PTB1 result')
    native.PretextRelease(h)
    check(native.PretextWalk(h,50,lines)===-1,'released handle')
    native.PretextReset()
  }
  const stamp=native.BenchNow()
  const after=JSON.parse(native.BenchMemory())
  check(native.BenchNow()>=stamp,'non-monotonic time')
  for(const sample of [before,after]) check(['jsBytes','processBytes','managedBytes'].every(k=>Number.isSafeInteger(sample[k])&&sample[k]>0),'memory fields')
  check(JSON.parse(native.BenchConfig()).text===config.text,'config encoding')
  return {globals,config,segments,widths,before,after,ptxLines:2,port:dll??null}
}
