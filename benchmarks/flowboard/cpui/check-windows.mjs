import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readFile,rmdir,unlink,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const {PNG}=createRequire(import.meta.url)('../../../runtime/node_modules/playwright-core/lib/utilsBundle.js')
const bundle=fileURLToPath(new URL('build/windows.cjs',import.meta.url))
const root=fileURLToPath(new URL('build/windows/',import.meta.url))
const width=1140,height=740
const sha=data=>createHash('sha256').update(data).digest('hex')

// Count the product card's #164E45 fill around its expected logical
// position. This rejects a blank texture, swapped channels and stale frames.
function greenFraction(data,view,x,y){
  const s=Math.min(width/view.width,height/view.height)
  const cx=(width-view.width*s)/2+x*s,cy=(height-view.height*s)/2+y*s
  let green=0,total=0
  for(let j=Math.ceil(cy-35*s);j<cy+35*s;j++){
    for(let i=Math.ceil(cx-90*s);i<cx+90*s;i++){
      const k=(j*width+i)*4
      if(Math.abs(data[k]-22)<6&&Math.abs(data[k+1]-78)<6&&Math.abs(data[k+2]-69)<6&&data[k+3]===255)green++
      total++
    }
  }
  return green/total
}

async function run(all,full){
  const name=(all?'all':'near')+(full?'-full':'-dirty')
  // A fresh directory prevents stale files from satisfying a readback check.
  const dir=await mkdtemp(resolve(root,'rgba-'))
  const args=[bundle,'--verify',dir,...(all?['--all']:[]),...(full?['--full']:[])]
  const output=execFileSync(process.execPath,args,{encoding:'utf8',windowsHide:true,timeout:120000})
  const [view,...captures]=output.trim().split(/\r?\n/).map(line=>JSON.parse(line))
  const expected=['first','pressed','reverse','dragged','released','undo','cancel',...(all?[]:['link','unlinked'])]
  assert.deepEqual(captures.map(c=>c.name),expected)
  assert.deepEqual([view.type,view.width,view.height,view.incremental],['ready',all?4160:1140,all?1760:740,!full])
  assert.ok(view.backend&&view.adapter)
  const frames={},hashes={},stats={}
  const [x,y]=all?[1970,842]:[570,376]
  for(const capture of captures){
    const {name:step,stats:s}=capture
    assert.equal(capture.type,'captured')
    const raw=resolve(dir,step+'.rgba')
    const data=await readFile(raw)
    assert.equal(data.length,width*height*4)
    assert.deepEqual([s.cards,s.edges],[200,step==='link'?4:3])
    const [dx,dy]=step==='reverse'?[-100,-45]:['dragged','released'].includes(step)?[145,30]:[0,0]
    assert.deepEqual([s.x,s.y],[x+dx,y+dy])
    assert.ok(greenFraction(data,view,s.x,s.y)>.48,name+' missing product card on '+step)
    if(dx===145)assert.ok(greenFraction(data,view,x,y)<.42,name+' old card not cleared on '+step)
    assert.ok(s.paint.draws>0&&s.paint.painted>0&&s.paint.total>=(all?1600:130))
    const patch=step==='reverse'||step==='dragged'
    assert.equal(s.patch,patch)
    if(patch){
      assert.equal(s.layouts,stats.pressed.layouts)
      assert.equal(s.moves,step==='reverse'?1:2)
      assert.equal(s.changed,3)
    }
    assert.equal(!!s.paint.dirty,patch&&!full)
    if(s.paint.dirty){
      const [l,t,r,b]=s.paint.dirty
      assert.ok(0<=l&&l<r&&r<=width&&0<=t&&t<b&&b<=height)
      assert.ok(s.paint.painted<s.paint.total)
    }
    hashes[step]=sha(data)
    frames[step]=data
    stats[step]=s
    await writeFile(resolve(root,name+'-'+step+'.png'),PNG.sync.write({width,height,data}))
    await unlink(raw)
  }
  await rmdir(dir)
  assert.equal(new Set(expected.slice(0,5).map(step=>hashes[step])).size,5)
  assert.equal(hashes.undo,hashes.first,'undo must restore every pixel')
  assert.equal(hashes.cancel,hashes.first,'cancel must restore every pixel')
  if(!all){
    assert.notEqual(hashes.link,hashes.first)
    assert.equal(hashes.unlinked,hashes.first,'link undo must restore every pixel')
  }
  console.log(name,view.backend,view.adapter,captures.length,'captures')
  return {frames,record:{name,view,hashes,stats}}
}

await mkdir(root,{recursive:true})
const proof={runs:[],comparisons:[]}
for(const all of [false,true]){
  const full=await run(all,true),dirty=await run(all,false)
  assert.deepEqual(full.record.view.inputs,dirty.record.view.inputs)
  proof.runs.push(full.record,dirty.record)
  for(const [step,a] of Object.entries(full.frames)){
    const b=dirty.frames[step]
    let pixels=0
    if(!a.equals(b)){
      for(let k=0;k<a.length;k+=4)if(a.readUInt32LE(k)!==b.readUInt32LE(k))pixels++
    }
    proof.comparisons.push({all,step,pixels})
  }
}
await writeFile(resolve(root,'checks.json'),JSON.stringify(proof,null,2)+'\n')
assert.deepEqual(proof.comparisons.filter(c=>c.pixels),[])
console.log('Native wgpu readbacks matched for',proof.comparisons.length,'full/dirty pairs in',root)
