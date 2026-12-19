// Exercise the Rust application and read back the native DX12 target directly.
// The probe uses an empty scratch directory and never opens the user's store.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readFile,rmdir,unlink,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {PNG}=createRequire(import.meta.url)('../../../runtime/node_modules/playwright-core/lib/utilsBundle.js')
const exe=resolve(process.env.NUO_STUDIO_EXE||'../../../runtime/nuo-renderer/studio/build/nuo-studio.exe')
const width=1140,height=740
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const proof={exe:hash(await readFile(exe)),width,height,captures:{},checks:{}}
await mkdir('build',{recursive:true})
const cwd=await mkdtemp(resolve('build/probe-'))
const raw=resolve(cwd,'studio.rgba')
const child=spawn(exe,['--probe'],{cwd,windowsHide:true,timeout:120000,stdio:['pipe','pipe','inherit']})
let error,state
child.on('error',e=>{error=e})
child.stdin.on('error',e=>{error=e})
const done=new Promise(resolve=>child.once('close',resolve))
const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]()

async function command(...args){
  if(args.length)child.stdin.write(JSON.stringify(args)+'\n')
  const line=await lines.next()
  if(error)throw error
  assert.ok(!line.done,'Missing response to '+JSON.stringify(args))
  state=JSON.parse(line.value)
  assert.equal(state.pid,child.pid)
  assert.equal(state.backend,'Dx12')
  assert.ok(state.adapter)
  proof.adapter??=state.adapter
  assert.equal(state.adapter,proof.adapter)
  assert.deepEqual([state.resources.width,state.resources.height],[width,height])
  return state.page
}

async function click(x,y){
  await command('down',x,y)
  return command('up',x,y)
}
async function drag(x,y,u,v){
  await command('down',x,y)
  await command('move',(x+u)/2,(y+v)/2)
  await command('move',u,v)
  return command('up',u,v)
}
const key=(name,ctrl=false,shift=false)=>command('key',name,ctrl,shift)
async function tab(index){
  const p=await command('tab',index)
  assert.equal(state.tab,index)
  return p
}

async function capture(name){
  await command('capture')
  const data=await readFile(raw)
  // A later missing write must never pass by reusing an earlier readback.
  await unlink(raw)
  assert.equal(data.length,width*height*4)
  const file='native-'+name+'.png'
  await writeFile('build/'+file,PNG.sync.write({width,height,data}))
  proof.captures[name]={file,rgbaSha256:hash(data),tab:state.tab,frames:state.frames,
    primitives:state.primitives,resources:state.resources}
  return data
}

function count(data,[l,t,r,b],test){
  let n=0
  for(let y=Math.round(t);y<Math.round(b);y++)for(let x=Math.round(l);x<Math.round(r);x++){
    const i=4*(y*width+x)
    if(test(data[i],data[i+1],data[i+2],i))n++
  }
  return n
}
const changed=(a,b,box)=>count(a,box,(r,g,v,i)=>r!==b[i]||g!==b[i+1]||v!==b[i+2])
const accent=(r,g,b)=>r<95&&g>70&&g<180&&b>190
const ink=(r,g,b)=>Math.max(r,g,b)<160

async function board(original){
  const initial=await tab(0)
  assert.deepEqual([initial.cards,initial.visible,initial.edges,initial.title,initial.x,initial.y],
    [200,15,3,'产品方案',570,376])
  assert.ok(count(original,[485,344,655,407],accent)>6500)
  const title='设计评审'
  assert.equal((await command('double',570,376)).editing,true)
  assert.equal(state.caret.length,3)
  await command('composition','sheji')
  assert.equal(state.page.title,initial.title)
  await command('text',title)
  assert.equal((await key('Enter')).title,title)
  assert.deepEqual(state.caret,[])
  const renamed=await capture('renamed')
  assert.ok(changed(original,renamed,[550,357,650,395])>120)
  await command('double',570,376)
  await command('text','取消改名')
  assert.equal((await key('Escape')).title,title)

  const moved=await drag(570,376,606,392)
  assert.deepEqual([moved.x,moved.y],[606,392])
  const linked=await drag(718,392,930,600)
  assert.equal(linked.edges,4)
  const connected=await capture('linked')
  assert.ok(changed(renamed,connected,[724,380,806,616])>90)
  assert.equal((await click(890,32)).edges,3)
  assert.equal((await click(976,32)).edges,4)
  await key('z',true)
  assert.equal((await key('z',true)).x,570)
  await command('shift',true)
  const group=await drag(64,90,714,420)
  await command('shift',false)
  assert.equal(group.selected,6)
  const shifted=await drag(570,376,602,393)
  assert.deepEqual([shifted.selected,shifted.x,shifted.y],[6,602,393])
  const grouped=await capture('group')
  assert.ok(changed(renamed,grouped,[80,100,350,215])>1200,'another card did not move')
  assert.equal(changed(renamed,grouped,[820,100,1040,215]),0,'unselected card moved')
  await key('z',true)
  await command('down',570,376)
  await command('move',600,390)
  assert.equal((await command('cancel')).x,570)
  const zoom=await command('wheel',570,376,-100)
  assert.ok(zoom.scale>1&&Math.abs(zoom.x-570)<0.01)
  const all=await click(804,32)
  assert.equal(all.visible,200)
  const overview=await capture('all')
  // Check the label on every card. The new light surfaces have little
  // chroma, so counting pastel background pixels would be misleading.
  for(let i=0;i<200;i++){
    const col=i%16-7,row=Math.floor(i/16)-6
    const x=all.x+(260*col+100*Math.max(-2,Math.min(2,col)))*all.scale
    const y=all.y+(112*row+(Math.abs(row)>2?Math.sign(row)*84:0))*all.scale
    const foreground=col===0&&row===0?(r,g,b)=>r>198&&g>198&&b>198:ink
    assert.ok(count(overview,[x-9,y-5,x+18,y+5],foreground)>3,'missing card '+i)
  }
  const near=await click(804,32)
  assert.equal(near.visible,15)
  assert.equal(near.title,title)
  proof.checks.board={title,selected:group.selected,links:linked.edges,all:all.visible,scale:all.scale}
}

async function document(original){
  const start=await tab(1)
  const {x,y,text}=start.blocks[1]
  assert.ok(text.startsWith('这次去东'))
  assert.ok(count(original,[x,y-11,x+68,y+11],ink)>90)
  const range=await drag(x,y,x+68,y)
  assert.equal(range.selection,'这次去东')
  assert.equal(range.bold,false)
  const selected=await capture('selection')
  const bold=await click(904,32)
  assert.equal(bold.bold,true)
  assert.equal(bold.selection,range.selection)
  const styled=await capture('bold')
  assert.ok(changed(selected,styled,[x,y-12,x+70,y+12])>25,'bold not painted')
  assert.equal((await key('z',true)).bold,false)
  assert.equal((await key('z',true,true)).bold,true)

  const todo=bold.blocks.findIndex(b=>b.kind==='todo'&&!b.done&&b.y>64&&b.y<height)
  assert.ok(todo>=0)
  const item=bold.blocks[todo]
  const checked=await click(item.x-24,item.y)
  assert.equal(checked.checked,start.checked+1)
  assert.equal(checked.blocks[todo].done,true)
  const marked=await capture('checked')
  assert.ok(changed(styled,marked,[item.x-35,item.y-10,item.x-13,item.y+10])>70)
  await click(x+68,y)
  const split=await key('Enter')
  assert.equal(split.blocks.length,start.blocks.length+1)
  assert.equal(split.blocks[1].text,'这次去东')
  assert.equal(split.blocks[2].text,text.slice(4))
  assert.equal(state.caret.length,3)
  const merged=await key('Backspace')
  assert.equal(merged.blocks.length,start.blocks.length)
  assert.equal(merged.blocks[1].text,text)
  assert.equal(merged.checked,checked.checked)
  proof.checks.document={selection:range.selection,bold:bold.bold,checked:checked.checked,
    blocks:start.blocks.length,splitBlocks:split.blocks.length}
}

async function feed(original){
  const start=await tab(2)
  assert.deepEqual([start.total,start.view,start.first],[10000,'feed',0])
  assert.ok(start.visible>0&&start.visible<10)
  const saved=await click(788,467)
  assert.equal(saved.saved,1)
  const marked=await capture('saved')
  assert.ok(changed(original,marked,[706,452,802,484])>40)
  const library=await click(90,392)
  assert.deepEqual([library.filter,library.count,library.first],[4,1,0])
  await click(90,188)
  assert.ok((await key('End')).first>9900)
  assert.equal((await key('Home')).first,0)
  assert.equal((await click(1040,32)).view,'compose')
  assert.equal(state.caret.length,3)
  const post='傍晚沿着海岸走，风把速写本翻到最后一页。'
  const reply='我也在等这张海边的画。'
  assert.equal((await command('text',post)).draft,post)
  const published=await click(748,556)
  assert.deepEqual([published.total,published.posts,published.first,published.latest],
    [10001,1,10000,post])
  const timeline=await capture('post')
  assert.ok(changed(original,timeline,[304,195,780,224])>200)
  const thread=await click(410,265)
  assert.equal(thread.view,'thread')
  assert.equal(thread.thread,published.first)
  assert.equal((await command('text',reply)).draft,reply)
  const sent=await click(748,675)
  assert.deepEqual([sent.replies,sent.reply,sent.draft],[1,reply,''])
  const replied=await capture('reply')
  assert.ok(count(replied,[347,327,762,353],ink)>130)
  proof.checks.feed={saved:saved.saved,post,reply,replies:sent.replies}
}

async function roundtrip(){
  await command('roundtrip')
  const saved=await tab(2)
  assert.deepEqual([saved.saved,saved.latest,saved.replies],[1,proof.checks.feed.post,1])
  assert.equal((await click(410,265)).reply,proof.checks.feed.reply)
  const doc=await tab(1)
  assert.equal(doc.checked,proof.checks.document.checked)
  const {x,y}=doc.blocks[1]
  assert.equal((await drag(x,y,x+68,y)).bold,true)
  const graph=await tab(0)
  assert.deepEqual([graph.title,graph.cards,graph.edges],[proof.checks.board.title,200,3])
  proof.checks.roundtrip=true
}

try{
  await command()
  // These pristine, unscaled RGBA frames are the Web parity references.
  const initial=[]
  for(const [i,name] of ['board','document','feed'].entries()){
    await tab(i)
    initial.push(await capture(name))
  }
  assert.equal(new Set(initial.map(hash)).size,3)
  await board(initial[0])
  await document(initial[1])
  await feed(initial[2])
  await roundtrip()
}finally{
  child.stdin.end('quit\n')
  const code=await done
  if(error)throw error
  assert.equal(code,0,'Studio exited with a failure or timed out')
}
await rmdir(cwd)
await writeFile('build/native-checks.json',JSON.stringify(proof,null,2)+'\n')
console.log('Native DX12 checks passed',proof.adapter,proof.checks)
