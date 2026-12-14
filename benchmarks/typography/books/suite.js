import {isWindows,nativeHost,now,counters,resetCounts} from '../platform.js'
import {createEngine,installWeb} from '../engines.js'

let live
const memory=()=>JSON.parse(nativeHost.BenchMemory())
const style=text=>({text,fontSize:16,lineHeight:21})
function warm(engine) {
  const sample=createEngine(engine)
  sample.prepare(style('Measure a line, then measure another.')).layout(140)
  sample.dispose()
}

// Signatures and sanity checks run outside timed spans. Include the exact
// text of every output line and delimit it, so different wraps matter.
function fingerprint(result) {
  let a=0x811c9dc5,b=5381,c=0
  for(const {text,width} of result.lines){
    if (!Number.isFinite(width)) throw Error('Invalid width')
    for(let i=0;i<=text.length;i++){
      const u=i<text.length?text.charCodeAt(i):10
      a=Math.imul(a^u,16777619)
      b=Math.imul(b,33)^u
    }
    c=Math.imul(c,31)+Math.round(width*1e6)|0
  }
  return [result.lines.length,a>>>0,b>>>0,c>>>0]
}

function scan(engine,blocks,flow){
  const e=live=createEngine(engine)
  resetCounts()
  let prepare=0,layout=0,resize=0,count=0,totalCount=0
  const records=[]
  let fallbacks=0
  for(let i=0;i<blocks.length;i++){
    const opts=style(blocks[i])
    const start=now()
    const p=e.prepare(opts)
    const ready=now()
    const wide=p.layout(640)
    const fitted=now()
    const narrow=p.layout(320)
    const done=now()
    prepare+=ready-start
    layout+=fitted-ready
    resize+=done-fitted
    if(flow && p.count){
      const t=now()
      const n=p.count(320)
      count+=now()-t
      totalCount+=n
      if(n!==narrow.lines.length) throw Error('Count and text disagree in block '+i)
    }
    if(p.path.includes('回退'))fallbacks++
    records.push([fingerprint(wide),fingerprint(narrow)])
  }
  return {prepare,layout,resize,count:totalCount?count:null,totalCount,
    coverage:{...e.counters,fallbackBlocks:fallbacks},calls:counters(),records}
}

function reader(engine,blocks) {
  const e=live=createEngine(engine)
  resetCounts()
  const jumps=[],changes=[],hits=[]
  const widths=[540,500,460,420,380,340,300,360,440,520,600,640]
  let checksum=0
  for(let i=0;i<40;i++){
    const index=Math.floor((i+0.5)*blocks.length/40)
    const opts=style(blocks[index])
    const start=now()
    const p=e.prepare(opts)
    const page=p.layout(480)
    jumps.push(now()-start)
    checksum+=page.lines.length
    const moving=now()
    for(const width of widths)checksum+=p.layout(width).lines.length
    changes.push((now()-moving)/widths.length)
    const repeated=now()
    for(let k=0;k<200;k++) checksum+=p.layout(640).lines.length
    hits.push((now()-repeated)/200)
  }
  return {jumps,changes,hits,checksum,calls:counters(),coverage:{...e.counters}}
}

globalThis.bookInstall=installWeb
globalThis.bookWarm=warm
globalThis.runSuite=config=>{
  const {mode,engine,blocks}=config
  if(isWindows){warm(engine);memory()}
  const before=isWindows?memory():null
  const out=mode==='reader'?reader(engine,blocks):scan(engine,blocks,mode==='flow')
  const after=isWindows?memory():null
  if(isWindows)live.dispose()
  return {...out,before,after}
}
