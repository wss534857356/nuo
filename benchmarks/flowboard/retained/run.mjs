import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import { start, dir, desktop, portrait, settle } from './harness.mjs'
import { checkFrame, regression } from './check.mjs'
import { initial, moving, size } from './reference.ts'

const steps=60, pairs=4
const targets=process.argv.includes('--before')?['before']:['before','after']
const checkOnly=process.argv.includes('--check')||targets.length===1
const label=new Date().toISOString().replaceAll(/[:.]/g,'-')
const out=join(dir,checkOnly?'diagnostics':'results',label)
await mkdir(out,{recursive:true})
const save=(name,value)=>writeFile(join(out,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx'})
const s=size(desktop.width,desktop.height)
const origin={x:583,y:369}
const trajectory=Array.from({length:steps},(_,i)=>[origin.x+i+1,origin.y+Math.round(46*Math.sin(2*Math.PI*(i+1)/steps))])
const expected=moving(initial,{id:'c',size:s,origin,now:{x:origin.x+steps,y:origin.y}})
const difference=(end,start)=>Object.fromEntries(Object.keys(start).map(k=>[k,end[k]-start[k]]))
const median=values=>{
  const sorted=values.slice().sort((a,b)=>a-b)
  return (sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2
}

async function sample(browser,target,round,instrument=false) {
  const {page,close}=await browser.open(target,desktop,instrument)
  try{
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    async function metrics() {
      const {metrics}=await cdp.send('Performance.getMetrics')
      return Object.fromEntries(metrics.filter(m=>['TaskDuration','ScriptDuration','RecalcStyleDuration','LayoutDuration']
        .includes(m.name)).map(m=>[m.name,m.value]))
    }
    const down=async()=>{
      await page.mouse.move(origin.x,origin.y)
      await page.mouse.down()
      await settle(page)
    }
    // Warm the card drag and SVG mutation branches outside the timed window.
    await down()
    await page.mouse.move(origin.x+32,origin.y+23,{steps:12})
    await page.mouse.up()
    await page.getByTestId('undo').click()
    await settle(page)
    await checkFrame(page,initial,s,'warm undo')
    const counts=()=>page.evaluate(()=>window.callCounts)
    const previous=instrument?await counts():null
    await down()
    const pressed=instrument?await counts():null
    await page.evaluate(()=>{
      window.moves=[]
      document.addEventListener('pointermove',e=>{if(e.buttons&1)window.moves.push([e.clientX,e.clientY])},true)
    })
    // No geometry reads, path parsing or WASM wrappers in the timing loop.
    const start=await metrics()
    for(const [x,y] of trajectory)await page.mouse.move(x,y)
    await settle(page)
    const delta=difference(await metrics(),start)
    const moved=instrument?await counts():null
    assert.deepEqual(await page.evaluate(()=>window.moves),trajectory)
    const during=await checkFrame(page,expected,s,'before release')
    await page.mouse.up()
    await settle(page)
    const end=instrument?await counts():null
    const released=await checkFrame(page,expected,s,'after release')
    await page.getByTestId('undo').click()
    await settle(page)
    await checkFrame(page,initial,s,'after undo')
    if(instrument){
      const calls={down:difference(pressed,previous),move:difference(moved,pressed),up:difference(end,moved)}
      assert.equal(calls.move.inputs,steps)
      assert.equal(calls.move.pui_layout,target==='before'?steps:0,JSON.stringify(calls))
      assert.equal(calls.move.pdg_move,target==='before'?0:steps,JSON.stringify(calls))
      return {target,calls,during,released}
    }
    const perMoveMs=Object.fromEntries(Object.entries(delta).map(([k,v])=>[k,v*1000/steps]))
    assert.ok(Number.isFinite(perMoveMs.TaskDuration)&&perMoveMs.TaskDuration>0)
    console.log(round,target,perMoveMs.TaskDuration.toFixed(3),'ms / event')
    return {round,target,perMoveMs,during,released}
  }finally{await close()}
}

const session=await start(targets)
const env={started:new Date().toISOString(),browser:session.version,cpu:os.cpus()[0].model,
  node:process.version,os:os.release(),desktop,portrait,steps,pairs,origin,trajectory,
  oracle:session.oracle,builds:session.builds}
try{
  console.log(out)
  await save('environment',env)
  const measured=[]
  if(!checkOnly){
    for(let round=1;round<=pairs;round++)for(const target of round%2?targets:[...targets].reverse()){
      measured.push(await sample(session,target,round))
    }
    await save('timings',measured)
  }
  const probes=[],checks=[]
  for(const target of targets){
    const probe=await sample(session,target,0,true)
    console.log(target,probe.calls)
    probes.push(probe)
    for(const viewport of [desktop,portrait]){
      const check=await regression(session,target,viewport,out)
      checks.push(check)
      console.log(check.label,check.frames.length,'frame checks')
    }
  }
  await save('checks',{probes,checks})
  if(!checkOnly){
    const summary={}
    for(const target of targets){
      const records=measured.filter(m=>m.target===target)
      const task=records.map(m=>m.perMoveMs.TaskDuration)
      summary[target]={taskMs:median(task),minTaskMs:Math.min(...task),maxTaskMs:Math.max(...task),
        scriptMs:median(records.map(r=>r.perMoveMs.ScriptDuration)),
        styleAndLayoutMs:median(records.map(r=>r.perMoveMs.LayoutDuration+r.perMoveMs.RecalcStyleDuration)),
        calls:probes.find(p=>p.target===target).calls}
    }
    await save('summary',{started:env.started,finished:new Date().toISOString(),steps,pairs,summary})
    console.log(summary)
  }
}finally{await session.close()}
