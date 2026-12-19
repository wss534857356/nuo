import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'

export const dir=fileURLToPath(new URL('.',import.meta.url))
const base=resolve(dir,'../../../runtime')
const flow=resolve(base,'../example/react/flowboard')
const dist=resolve(base,'dist/flowboard/web')
const read=(s,format='utf8')=>readFile(resolve(dist,s),format)
export const sha=s=>createHash('sha256').update(s).digest('hex')
export const escapeScript=s=>s.replace(/<\/script/gi,'<\\/script')
const input=await readFile(resolve(flow,'App.tsx'),'utf8')
const meta=await read('app.json')
const names={react:'React','react/jsx-runtime':'jsx','@nuo/runtime':'runtime','@nuo/components':'components'}

// Substitute fixture data only. Both modes retain 200 positions in graph
// state and the original three paths attached to the center card.
const grid=`
function benchmarkBoard(width,height) {
  const s=size(width,height)
  const all=width>=4000
  const cols=all?16:3,rows=Math.ceil(200/cols)
  const step=all?260:360
  const cx=all?7:1,cy=all?6:2
  const originX=all?150:210
  const originY=all?170:152
  const rangeX=originX+step*(cols-1)-s.w/2-s.pad
  const rangeY=originY+112*rows-s.top-s.h/2-24
  const cells={a:[cx-1,cy-2],b:[cx-1,cy+2],c:[cx,cy],d:[cx+1,cy-2],e:[cx+1,cy+2]}
  function place(id,col,row) {
    const r=all||row<5?row:row+1
    initial.positions[id]={u:(originX+col*step-s.w/2-s.pad)/rangeX,
      v:(originY+r*112-s.top-s.h/2-24)/rangeY}
  }
  if(initial.order.length===5){
    for(const [id,[col,row]] of Object.entries(cells))place(id,col,row)
    for(let row=0;row<rows;row++) for(let col=0;col<cols;col++){
      if(initial.order.length>=200 || Object.values(cells).some(p=>p[0]===col&&p[1]===row))continue
      const id='extra'+initial.order.length
      cards[id]=cards[['a','b','d','e'][initial.order.length%4]]
      place(id,col,row)
      initial.order=[...initial.order,id]
    }
  }
  if(initial.order.length!==200)throw Error('Bad fixture')
  return {...s,rangeX,rangeY}
}
function visible(g,s) {
  return g.order.filter(id=>{
    const p=locate(g,id,s)
    return p.x<s.width && p.y<s.bottom && p.x+s.w>0 && p.y+s.h>0
  })
}`
async function compile(mode) {
  let source=input.replace('const s=size(width,height)','const s=benchmarkBoard(width,height)')+grid
  assert.ok(source.includes('const s=benchmarkBoard(width,height)'))
  if(mode==='paired'){
    // Mark existing card boundaries in the flat display list for both
    // engines. No extra layout node is needed for Pixi's static card layer.
    source=source.replace('<Stack dragLayer={id}',"<Stack testId={'layer-'+id} dragLayer={id}")
    assert.ok(source.includes("testId={'layer-'+id}"))
    mode='editable'
  }
  if(mode==='editable'){
    source=source.replace('      place(id,col,row)',`
      cards[id]={...cards[id],name:cards[id].name.slice(0,2)+' '+String(initial.order.length+1).padStart(3,'0')}
      place(id,col,row)`)
    assert.ok(source.includes('cards[id]={...cards[id]'))
  }
  if(mode==='full'){
    source=source.replace(/preview=\{\{layer:id,[\s\S]*?\}\}\}\s*onDrag=/,'onDrag=')
    assert.ok(!source.includes('preview={{layer:id,'))
  }
  if(mode==='culled'){
    source=source.replace('graph.order.map(id=><Card','visible(graph,s).map(id=><Card')
    assert.ok(source.includes('visible(graph,s).map(id=><Card'))
  }
  const entry=mode==='editable'?'()=>globalThis.Nuo.React.createElement(App,{session:boardSession})':'App'
  const built=await build({absWorkingDir:dir,write:false,platform:'browser',target:'es2022',jsx:'automatic',
    format:'iife',bundle:true,minify:true,stdin:{resolveDir:flow,contents:'import App from "./App.tsx";globalThis.Nuo.start('+entry+','+meta+')'},
    plugins:[{name:'card-fixture',setup(b){
      b.onResolve({filter:/^[^./]/},({path})=>Object.hasOwn(names,path)?{path,namespace:'nuo'}:undefined)
      b.onLoad({filter:/.*/,namespace:'nuo'},({path})=>({contents:'module.exports=globalThis.Nuo.'+names[path]}))
      b.onLoad({filter:/App\.tsx$/},({path})=>{
        assert.equal(path,resolve(flow,'App.tsx'))
        return {contents:source,loader:'tsx',resolveDir:flow}
      })
    }}]})
  return built.outputFiles[0].text
}
export async function fixture({paired=false}={}){
  const host=await read('host.js')
  const wasm=await read('scene.wasm','base64')
  const mark=await read('assets/mark.png','base64')
  const css=await read('style.css')
  const tag=(attrs,body)=>'<script type="application/octet-stream" '+attrs+'>'+body+'</script>'
  const template=(await read('index.html'))
    .replace('<link rel="stylesheet" href="style.css">',()=>'<style>'+css+'</style>')
    .replace('<script data-nuo-entry src="host.js"></script>',()=>
      tag('data-wasm="scene.wasm"',wasm)+tag('data-asset="mark.png"',mark)+tag('data-module="app.js"','__CARD_APP__')+
      '<script data-nuo-entry="__ENGINE__">'+escapeScript(host)+'</script>')
  assert.ok(template.includes('__ENGINE__')&&template.includes('__CARD_APP__'))
  const apps={}
  for(const key of ['full','local','culled','editable'])apps[key]=await compile(key)
  if(paired)apps.paired=await compile('paired')
  return {template,apps,hashes:{host:sha(host),wasm:sha(Buffer.from(wasm,'base64')),source:sha(input),
    ...Object.fromEntries(Object.entries(apps).map(([k,v])=>[k,sha(v)]))}}
}
export const htmlFor=(data,engine,mode)=>data.template.replace('__ENGINE__',engine)
  .replace('__CARD_APP__',()=>escapeScript(data.apps[mode]))
