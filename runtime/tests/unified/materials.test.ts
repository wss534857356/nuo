import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setImmediate as flush} from 'node:timers/promises'
import {test} from 'node:test'
import {fromWasm} from '@nuo/core'
import {copyBackdrops,createController,decodeFrame,sameBackdrops,type Presentation,type Scene} from '@nuo/protocol'
import type {HostFrame,MotionPatch} from '@nuo/protocol/host'
import {compileStyles} from '../../scripts/styles.mjs'
import {blur,cubicBezier,defineStyle,saturate,spring,styled,timing} from '../../packages/components/styles.ts'
import {motionPlan,createMotion} from '../../packages/renderer/motion.ts'
import {resolveBackdrop,sceneBackdrop} from '../../packages/renderer/backdrop.ts'

test('styles | portable CSS and typed values describe the same painted surface',()=>{
  const rule=compileStyles(`.bar {
    padding: 8px 12px 16px; border: 1px solid #fff8; border-radius: 20px;
    background: rgb(255 255 255 / 62%); backdrop-filter: blur(12px) saturate(120%);
    transform: translate(12px,-8px) translateX(-1px);
    transition: transform .24s cubic-bezier(.2,0,.2,1), opacity 100ms linear;
    align-items:center; justify-content:space-between;
  }
  .small, .bar {color:#def}
  .small {color:rgba(14, 24, 90, .2)}
  .dark {-nuo-material:frosted-dark; -nuo-fallback: #123;}`)
  assert.deepEqual(rule.bar,defineStyle({
    padding:[8,12,16,12],borderWidth:1,borderColor:'#FFFFFF88',radius:20,
    background:'#FFFFFF9E',backdrop:[blur({sigma:12}),saturate(1.2)],
    translateX:11,translateY:-8,transition:{
      transform:timing(240,cubicBezier(.2,0,.2,1)),opacity:timing(100,[0,0,1,1])
    },align:'center',justify:'space-between',color:'#DDEEFF'
  }))
  assert.equal(rule.small.color,'#0E185A33')
  assert.deepEqual(resolveBackdrop(rule.bar),{tint:'#FFFFFF9E',sigma:12,saturation:1.2,fallback:'#F4F8F6'})
  assert.equal(resolveBackdrop(rule.dark)?.fallback,'#112233')
  assert.deepEqual(styled({style:[false,undefined,null,{radius:7},{radius:10,width:100}],radius:5}),{radius:5,width:100})
  assert.throws(()=>styled({style:{onPress:()=>{}} as any}),/Unsupported/)
})

test('styles | invalid classes, units and unsupported filters get a source location',()=>{
  for(const code of [
    '.a .b{width:0}', '.a:hover{color:#eee}', '@media screen {}','.a{background:url(pic)}',
    '.a{unknown:test}', '.a{width:5vw}', '.a{padding:12px!important}', '.a{opacity:2}',
    '.a{transform:rotate(12deg)}','.a{transition:all 1s}', '.a{filter:blur(3px)}',
    '.a{backdrop-filter:saturate(2) blur(3px)}','.a{backdrop-filter:blur(-3px)}',
    '.a{backdrop-filter:blur(129px)}','.a{-nuo-material:frosted;backdrop-filter:blur(12px)}',
    '.a{background:var(--color)}','.a{color:#ffzzcc}', '.__proto__{height:1px}'
  ]) assert.throws(()=>compileStyles('\n'+code,'test.nuo.css'),/test\.nuo\.css:2:\d+/,code)
})

test('materials | only ordered, finite filters and opaque fallbacks are accepted',()=>{
  assert.throws(()=>resolveBackdrop({material:'frosted',backdrop:[]}),/not both/)
  assert.throws(()=>resolveBackdrop({material:'frosted',fallback:'#ff00ff30'}),/fallback/)
  assert.throws(()=>resolveBackdrop({backdrop:[saturate(1),blur({sigma:1})]}),/blur/)
  assert.throws(()=>resolveBackdrop({backdrop:[blur({sigma:NaN})]}),/Invalid/)
  assert.throws(()=>sceneBackdrop({opacity:.4},0),/Unsupported/)
  assert.equal(resolveBackdrop({material:'none'}),undefined)
  assert.equal(resolveBackdrop({backdrop:[]}),undefined)
  const surface=sceneBackdrop({x:0,y:0,width:10,height:15,material:'frosted'},1)
  const copied=copyBackdrops([surface],1)
  assert.ok(sameBackdrops(copied,[surface]))
  assert.notEqual(copied?.[0],surface)
  assert.equal(sameBackdrops(copied,[{...surface,sigma:4}]),false)
  for(const bad of [{at:2},{at:-1},{at:.5},{width:-1},{y:Infinity},{radius:NaN},{saturation:9}])
    assert.throws(()=>copyBackdrops([{...surface,...bad}],1),/Invalid/)
  assert.throws(()=>copyBackdrops([surface,{...surface,at:0}],1),/Invalid/)
  assert.throws(()=>copyBackdrops(Array(65).fill(surface),1),/count/)
})

test('materials | paint-only changes survive activation, failed updates and reconnect without touching hits', async t=>{
  const core=fromWasm(readFileSync(new URL('../../build/unified/scene.wasm',import.meta.url)))
  const displayed:Presentation[]=[],errors:Error[]=[]
  let session=0,fail=false,count=0
  const controller=createController({core,view:1,nextSession:()=>++session,sceneMutations:true,
    prepare:data=>()=>{
      if(fail) throw Error('simulated presenter failure')
      displayed.push(data)
    },error:e=>errors.push(e)})
  t.after(()=>controller.dispose())
  const scene:Scene={viewBox:[0,0,50,40],rects:[
    {id:7,x:0,y:0,width:50,height:40,fill:'#cccccc',label:'button',onPress:()=>count++}],
  }
  const glass={...sceneBackdrop({x:0,y:0,width:40,height:40,background:'#FFFFFF7F'},1)}
  controller.submit({...scene,backdrops:[glass]})
  glass.sigma=20
  await flush()
  assert.equal(displayed[0].backdrops?.[0].sigma,12)
  assert.equal(controller.hit(8,8),7)
  assert.equal(controller.press(controller.active()!,7,1),true)
  assert.equal(count,1)
  controller.submit({...scene,backdrops:[glass]})
  await flush()
  const delta=decodeFrame(displayed[1].bytes)
  assert.equal(delta.kind,6)
  assert.deepEqual(delta.puts,[])
  assert.equal(displayed[1].backdrops?.[0].sigma,20)
  const prior=controller.active()
  fail=true
  controller.submit(scene)
  await flush()
  assert.deepEqual(controller.active(),prior)
  assert.equal(errors.length,1)
  fail=false
  controller.recover()
  await flush()
  assert.equal(displayed.at(-1)!.session,2)
  assert.equal(displayed.at(-1)!.backdrops?.[0].sigma,20)
  assert.equal(decodeFrame(displayed.at(-1)!.bytes).kind,1)
  controller.submit(scene)
  await flush()
  assert.equal(displayed.at(-1)!.backdrops,undefined)
})

function timeline(){
  let ms=0,reduced=false,tick:(()=>void)|undefined,commits=0
  let latest:MotionPatch[]=[]
  const engine=createMotion({render(){commits++},motion:{
    now:()=>ms,reduced:()=>reduced,
    request(fn){assert.equal(tick,undefined);tick=fn},
    cancel(){tick=undefined},patch(changes){latest=changes}
  }})
  const frame:HostFrame={title:'test',nodes:[]}
  return {
    set(...plans:ReturnType<typeof motionPlan>[]){engine.commit(frame,plans)},
    advance(at:number){ms=at;const cb=tick;tick=undefined;cb?.()},
    read:(token=1)=>latest.find(p=>p.token===token)!,
    reduce:()=>{reduced=true}, pending:()=>!!tick, commits:()=>commits,dispose:engine.dispose,
  }
}
test('motion | nested translations add, opacity stays local, ticks never mount a new frame',()=>{
  const time=timeline(), tween=timing(200,[0,0,1,1])
  const outer=(x:number)=>motionPlan({translateX:x,transition:{transform:tween}},1,[1,2])
  const inner=(y:number,a:number)=>motionPlan({translateY:y,opacity:a,transition:{transform:tween,opacity:tween}},2,[2])
  time.set(outer(20),inner(0,1))
  assert.equal(time.pending(),false)
  assert.equal(time.read(2).dx,20)
  time.set(outer(120),inner(-80,.4))
  time.advance(100)
  assert.ok(Math.abs(time.read(2).dx-70)<.001)
  assert.ok(Math.abs(time.read(2).dy+40)<.001)
  assert.ok(Math.abs(time.read(2).opacity!-.7)<.001)
  assert.equal(time.read(1).opacity,undefined)
  time.set(outer(120),inner(-80,.4)) // equivalent props must not restart
  time.advance(200)
  assert.equal(time.pending(),false)
  assert.equal(time.read(2).dy,-80)
  assert.equal(time.commits(),3)
})

test('motion | retargeting springs preserves position and velocity across refresh rates',()=>{
  for(const dampingRatio of [.6,1,1.7]){
    const move=(x:number)=>motionPlan({translateX:x,motion:{translateX:spring({dampingRatio})}},1,[1])
    const a=timeline(), b=timeline()
    for(const t of [a,b]) {t.set(move(0));t.set(move(100))}
    for(let i=10;i<70;i+=10) a.advance(i)
    a.advance(70);b.advance(70)
    assert.equal(a.read().dx,b.read().dx)
    const before=a.read().dx
    a.set(move(-50))
    assert.ok(Math.abs(a.read().dx-before)<1e-7)
    a.advance(71)
    assert.ok(a.read().dx>before,'forward velocity must carry over on reversal')
    a.advance(10000)
    assert.equal(a.read().dx,-50)
    assert.equal(a.pending(),false)
    b.reduce();b.advance(71)
    assert.equal(b.read().dx,100);assert.equal(b.pending(),false)
    a.dispose();b.dispose()
  }
})

test('motion | reject malformed parameters, stop on removal, disposal or zero duration',()=>{
  const t=timeline()
  for(const spec of [timing(-20),timing(100,[0,0,3,1]),spring({mass:0}),spring({stiffness:NaN})])
    assert.throws(()=>motionPlan({motion:{translateX:spec}},1,[1]),/Invalid/)
  const go=(x:number,d=500)=>motionPlan({translateX:x,motion:{translateX:timing(d)}},1,[1])
  t.set(go(0));t.set(go(30,0))
  assert.equal(t.pending(),false)
  assert.equal(t.read().dx,30)
  t.set(go(10));assert.ok(t.pending())
  t.set();assert.equal(t.pending(),false)
  t.set(go(30));t.set(go(60));t.dispose();assert.equal(t.pending(),false)
})
