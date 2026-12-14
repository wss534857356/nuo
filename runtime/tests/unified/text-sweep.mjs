import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {cp,readFile,writeFile,mkdir} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {launch} from '../browser-host/edge.mjs'

// Use an isolated application with the release hosts, never replace the demo.
process.chdir(fileURLToPath(new URL('../../',import.meta.url)))
const dir=resolve('build/unified/text-sweep')
const win=join(dir,'windows')
const texts=['拖动卡片移动位置，按住圆点拖到另一张卡片即可连线','项目进度 75% · React 19.3.1',
  '白板里的 Markdown 与 CSS','按 Enter 键继续 →','10:25 剩余 34 分钟','中文 ABC 🤝🏽 跨端']
const cases=texts.flatMap((text,i)=>Array.from({length:141},(_,n)=>({text,width:80+n,id:'sample-'+i+'-'+(80+n)})))
function mount(rows,meta){
  const {React:{createElement:h},components:{Window,Text},start}=globalThis.Paper
  function App(){
    return h(Window,{title:meta.title},rows.map(({text,id,width})=>h(Text,
      {testId:id,key:id,absolute:true,width,fontSize:16,weight:400,lineHeight:21,wrap:true},text)))
  }
  start(App,meta)
}
const meta=JSON.parse(await readFile('dist/typography/web/app.json','utf8'))
const source='('+mount.toString()+')('+JSON.stringify(cases)+','+JSON.stringify(meta)+')'
await mkdir(dir,{recursive:true})
await cp('dist/typography/windows',win,{recursive:true,filter:path=>!path.endsWith('app.js')})
await writeFile(join(win,'app.js'),source)
const plan=join(dir,'plan.json')
await writeFile(plan,JSON.stringify([{op:'state',id:'sweep'}]))
const run=spawnSync(join(win,'PaperHost.exe'),['--verify',dir,plan],{cwd:win,windowsHide:true,timeout:90000})
if(run.error) throw run.error
if(run.status!==0) throw Error(await readFile(join(dir,'failure.log'),'utf8'))
const proof=JSON.parse(await readFile(join(dir,'verification.json'),'utf8'))
const nodes=proof.states[0].nodes
const browser=await launch()
try {
  const page=await browser.newPage({viewport:{width:1016,height:761},offline:true})
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  const html=await readFile('dist/typography/index.html','utf8')
  const app=(await readFile('dist/typography/web/app.js','utf8')).replace(/<\/script/gi,'<\\/script')
  assert.equal(html.split(app).length,2)
  await page.setContent(html.replace(app,()=>source))
  await page.locator('#app[data-ready=true]').waitFor({timeout:15000})
  const web=await page.evaluate(()=>Object.fromEntries(Array.from(document.querySelectorAll('[data-line-count]'),
    el=>[el.dataset.testid,[...el.querySelectorAll('[data-line]')].map(l=>l.textContent)])))
  assert.deepEqual(errors,[])
  const differences=[]
  for(const {id,width,text} of cases){
    const native=nodes[id].visibleLines.map(l=>l.text)
    assert.ok(web[id]?.length && native.length,id)
    if(JSON.stringify(native)!==JSON.stringify(web[id])) differences.push({id,width,text,native,web:web[id]})
  }
  const summary={browser:browser.version(),texts,widths:[80,220],fontSize:16,lineHeight:21,count:cases.length,
    nativeBatches:proof.measureRunsCalls,matched:cases.length-differences.length,probe:web['sample-1-81'],differences}
  await writeFile(join(dir,'results.json'),JSON.stringify(summary,null,2)+'\n')
  console.log(summary.matched+'/'+summary.count,'matching paragraph splits, batches:',summary.nativeBatches,
    '81 px:',summary.probe,'first discrepancies:',differences.slice(0,3))
  assert.equal(summary.nativeBatches,texts.length)
  assert.deepEqual(summary.probe,['项目进度','75% · React','19.3.1'])
  assert.equal(differences.length,0,'Inspect build/unified/text-sweep/results.json')
}finally{await browser.close()}
