import {nativeHost,isWindows,now,resetCounts,counters} from './platform.js'
import {createEngine,engines,prepareRich,installWeb} from './engines.js'
import corpus from '../../docs/text-sweep.json'

const mixed='清晨 06:45，潮水刚退。沿着海边的木栈道往北走，白鹭从礁石背后飞起。灯塔还亮着，地图上把这里标作 North Point。项目进度 75% · React 19.3.1。'
// Preserve these benchmark strings, including the legacy name, for comparability.
const article=(mixed+' Paper uses the same code on both platforms. ').repeat(28)
const different=i=>({text:'第 '+(i+101)+' 项 · '+mixed+' '+(i*17+19)+' px'})
const commonWidths=[81,120,155,178,199,221,256,301,336,379,412,448,512]
const opts=text=>({text,fontSize:16,lineHeight:21})
const summary=p=>[p.truncated,...p.lines.map(l=>l.text)]
const widthAt=i=>160+((i*37)%419)
const availability={intl:typeof Intl!=='undefined',segmenter:typeof globalThis.Intl?.Segmenter==='function'}
const nativeMemory=()=>JSON.parse(nativeHost.BenchMemory())
const meter=(n,fn)=>{
  resetCounts()
  let checksum=0
  const start=now()
  for(let i=0;i<n;i++)checksum+=fn(i)
  const elapsed=now()-start
  if(!Number.isFinite(checksum)||checksum<=0||!Number.isFinite(elapsed)||elapsed<0)
    throw Error('Invalid timed result '+[n,checksum,elapsed])
  return {n,elapsed,perOp:elapsed/n,checksum,...counters()}
}
function timings(id){
  const rows={}
  // Warm compiled code on unrelated inputs. Clear caches outside each sample.
  function use(fn){
    const engine=createEngine(id)
    try{return fn(engine)}finally{engine.dispose()}
  }
  use(e=>{
    const p=e.prepare(opts('Before the test · 热身叠放文字 '.repeat(4)))
    for(let i=0;i<48;i++)p.layout(80+i)
  })
  const inputs=Array.from({length:64},(_,i)=>different(i))
  use(e=>{
    const work=inputs.slice(0,32)
    rows.prepare=meter(work.length,i=>e.prepare(work[i]).naturalWidth)
    rows.prepare.coverage={...e.counters}
  })
  function changing(key,text,n){
    use(e=>{
      const p=e.prepare(opts(text))
      for(let i=0;i<16;i++)p.layout(widthAt(i+100))
      rows[key]=meter(n,i=>{
        const result=p.layout(widthAt(i))
        return result.lines.length+result.lines.at(-1).text.length
      })
      rows[key].coverage={...e.counters}
    })
  }
  changing('mixed',mixed,1600)
  changing('long',article,96)
  if(id!=='ptx1')use(e=>{
    const p=e.prepare(opts(article))
    for(let i=0;i<20;i++)p.count(widthAt(i+100))
    rows.count=meter(600,i=>p.count(widthAt(i)))
    rows.count.coverage={...e.counters}
  })
  use(e=>{
    const paragraphs=inputs.map(item=>e.prepare(item))
    rows.batch=meter(12,i=>{
      let sum=0
      for(const p of paragraphs)sum+=p.layout(widthAt(i)).lines.length
      return sum
    })
    rows.batch.coverage={...e.counters}
  })
  use(e=>{
    const p=e.prepare(opts(mixed))
    p.layout(290)
    rows.cache=meter(18000,()=>p.layout(290).lines.length)
    rows.cache.coverage={...e.counters}
  })
  if(id==='pretext'){
    const rich=prepareRich()
    for(let i=0;i<12;i++)rich(widthAt(i+50))
    rows.rich=meter(160,i=>rich(widthAt(i)).length)
  }
  return {id,rows,availability,characters:{mixed:mixed.length,long:article.length}}
}
function checks(){
  const instances=engines.map(createEngine)
  const records=[]
  function compare(group,text,widths,overrides={}){
    const handles=instances.map(e=>e.prepare({...opts(text),...overrides}))
    for(const width of widths){
      const [a,b,c]=handles.map(p=>p.layout(width))
      if(text && !text.includes('\n') && !overrides.maxLines && handles[1].count(width)!==handles[2].count(width))
        throw Error('Line count mismatch for '+text+' at '+width)
      const ptxSame=JSON.stringify(summary(a))===JSON.stringify(summary(b))
      const portExact=JSON.stringify(summary(b))===JSON.stringify(summary(c)) &&
        b.lines.every((l,i)=>Math.abs(l.width-c.lines[i].width)<1e-6)
      const port=handles[2].path.startsWith('C++')
      records.push({group,text,width,opts:overrides,ptxSame,portExact,port,
        lines:handles.map((_,i)=>summary([a,b,c][i])),
        widths:[a,b,c].map(v=>v.lines.map(l=>+l.width.toFixed(6)))})
    }
  }
  for(const s of corpus.texts) compare('sweep',s,Array.from({length:141},(_,i)=>i+80))
  for(const text of [
    '中英混排，“标点”与《换行》。', '调整 👨‍👩‍👧‍👦 和 café 🇨🇳 👍🏽 的行宽。', 'Supercalifragilisticexpialidocious / Paper',
    'https://demo.example.com/a-b/v1.0', 'A\u00a0B 123.45% / 1,234.56', '零宽\u200b间隔 AVATAR office',
    '上段\n\n下段\n', 'soft\u00adhyphenation and inter\u00adnational', '', '漢字とカタカナ、折り返し。'
  ]) compare('stress',text,[8,16,33,54,81,114,172,240])
  for(const maxLines of [1,2,3]) compare('ellipsis',mixed,commonWidths,{maxLines})
  const coverage={...instances[2].counters}
  instances.forEach(e=>e.dispose())
  return {records,coverage,availability}
}

let retained
function preheat(engine){
  const e=createEngine(engine)
  e.prepare(opts('测量字体 Warm up 101')).layout(160)
  e.dispose()
}
function allocate(engine){
  retained=createEngine(engine)
  let checksum=0
  for(let i=0;i<96;i++){
    const p=retained.prepare(different(i))
    for(const width of [181,281,381,481])checksum+=p.layout(width).lines.length
  }
  return {checksum,coverage:{...retained.counters}}
}
export function runSuite({mode,engine}){
  if(mode==='preheat'){preheat(engine);return true}
  if(mode==='time')return timings(engine)
  if(mode==='check')return checks()
  if(mode==='retain')return allocate(engine)
  if(mode==='memory'&&isWindows){
    preheat(engine)
    nativeMemory()
    const before=nativeMemory()
    const proof=allocate(engine)
    const after=nativeMemory()
    retained.dispose()
    return {before,after,...proof}
  }
  throw Error('Unknown mode '+mode)
}

globalThis.runSuite=runSuite
if(!isWindows){
  globalThis.startAB=(scene,compiled)=>{
    const sizes=installWeb(scene,compiled)
    const instances=new Map()
    function clear(){
      for(const instance of instances.values()) instance.dispose()
      instances.clear()
    }
    document.fonts?.addEventListener('loadingdone',clear)
    globalThis.nuoAB={layout(engine,options){
      const {text,width,fontSize=16,lineHeight=21,maxLines=0}=options
      if(!instances.has(engine))instances.set(engine,createEngine(engine))
      const p=instances.get(engine).prepare({text,fontSize,lineHeight,maxLines})
      const result=p.layout(width)
      return {...result,height:result.lines.length*lineHeight,path:p.path}
    },clear}
    return sizes
  }
}
