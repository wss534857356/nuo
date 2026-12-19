import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test, type TestContext } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { transformSync } from 'esbuild'
import { createElement as h, memo, type ComponentType } from 'react'
import { fromWasm } from '@nuo/core'
import { decodeReplace, type Presentation } from '@nuo/protocol'
import type { AppMeta, DragPatch, Host, HostFrame, Widget } from '@nuo/protocol/host'
import { mountRenderer } from '@nuo/renderer'

// Node 24 strips TypeScript directly. Transform only JSX, preserving one
// instance of React across the runtime, renderer and test components.
const hook = registerHooks({
  resolve(specifier,context,next) {
    if(context.parentURL?.includes("/example/react/") && /^(react(\/|$)|@nuo\/)/.test(specifier)) return next(specifier,{...context,parentURL:import.meta.url})
    return next(specifier,context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const { code } = transformSync(readFileSync(new URL(url), 'utf8'), {
      loader: 'tsx', jsx: 'automatic', format: 'esm', target: 'es2022', sourcefile: url,
    })
    return { format: 'module', source: code, shortCircuit: true }
  },
})
const { install } = await import('@nuo/runtime/boot')
const { Window, SceneView, Rect, Stack, DragArea, BackdropFilter, blur } = await import('@nuo/components')
const { default: Flowboard } = await import('../../../example/react/flowboard/App.tsx')
const { MeasuredWindow, Buttons, Controls, AsyncLayer } = await import('./renderer-fixtures.tsx')
hook.deregister()

const wasm = readFileSync(new URL('../../build/unified/scene.wasm', import.meta.url))
const options = { timeout: 5000 }
const ids = (scene: Presentation) => decodeReplace(scene.bytes).rects.map(r => r.id)
const box = (w: Widget) => [w.x, w.y, w.width, w.height]

function memoryHost(t: TestContext) {
  const bus = new EventEmitter()
  const core = fromWasm(wasm)
  const frames: HostFrame[] = []
  const scenes: Presentation[] = []
  const errors: string[] = []
  const measures: Parameters<Host['measure']>[0][] = []
  let size = { width: 320, height: 200 }
  let disposed = 0
  const host: Host = {
    core, viewport: () => size,
    measure(node) {
      measures.push(node)
      const font = node.fontSize ?? 16
      return { width: Array.from(node.text ?? '').length * font / 2 + .2, height: font - .25 }
    },
    render(frame) { frames.push(frame); bus.emit('frame') },
    present(token, data) {
      assert.equal(token, data.view)
      scenes.push(data)
      bus.emit('scene')
    },
    now: () => 0, load: () => '', save() {}, ring() {}, scheduleBell() {},
    report(message) {
      if (bus.listenerCount('error')) bus.emit('error', new Error(message))
      else errors.push(message)
    },
    dispose() { disposed++ },
  }
  t.after(() => { assert.deepEqual(errors, []) })
  function widget(id: string) {
    const w = frames.at(-1)?.nodes.find(n => n.testId === id)
    assert.ok(w, 'missing widget ' + id)
    return w
  }
  function scene(id: string) {
    const token = widget(id).token
    const data = scenes.findLast(p => p.view === token)
    assert.ok(data, 'missing presentation for ' + id)
    return data
  }
  async function next(kind: 'frame' | 'scene', run: () => void) {
    const done = once(bus, kind, { signal: t.signal })
    run()
    await done
    await flush() // allow queued controller activation and React effects
    assert.deepEqual(errors, [])
  }
  async function rejected(pattern: RegExp, run: () => void) {
    const result = once(bus, 'error', { signal: t.signal })
    run()
    const [error] = await result
    assert.match(error.message, pattern)
    await flush()
  }
  function resize(width: number, height: number) { size = { width, height } }
  return { host, frames, scenes, widget, scene, next, rejected, resize, measures, disposed: () => disposed }
}

function setup(t: TestContext) {
  const env = memoryHost(t)
  const root = mountRenderer(env.host)
  t.after(() => root.dispose())
  function button(id: string) { root.input({ kind: 'button', token: env.widget(id).token }) }
  function pointer(p: Presentation, x = 15, downX = x) {
    root.input({ kind: 'press', token: p.view, session: p.session, view: p.view, revision: p.revision,
      source: 1, x, y: 15, downX, downY: 15 })
  }
  return { ...env, root, button, pointer }
}

function application(t: TestContext, env: ReturnType<typeof memoryHost>, factory = (): Host | Promise<Host> => env.host) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Nuo')
  const legacy = Object.getOwnPropertyDescriptor(globalThis, 'Paper')
  const boot = install(factory, e => assert.fail(String(e)))
  t.after(() => {
    if (!env.disposed()) boot.dispose()
    if (previous) Object.defineProperty(globalThis, 'Nuo', previous)
    else Reflect.deleteProperty(globalThis, 'Nuo')
    if (legacy) Object.defineProperty(globalThis, 'Paper', legacy)
    else Reflect.deleteProperty(globalThis, 'Paper')
  })
  const api = (globalThis as typeof globalThis & {
    Nuo: { start(App: ComponentType, meta: AppMeta): void }
  }).Nuo
  assert.equal(Reflect.get(globalThis,'Paper'),api,'API 1 bundles must share the Nuo runtime')
  const start = (App: ComponentType) => api.start(App, {
    id: 'layout-test', title: 'Layout', width: 320, height: 200, minWidth: 1, minHeight: 1,
  })
  return { ...boot, start }
}

test('materials | a host without filters or a frame clock gets the final position and opaque fallback', options, async t => {
  const {next,root,widget}=setup(t)
  await next('frame',()=>root.render(h(Window,{title:'fallback'},
    h(Stack,{testId:'plate',style:[{width:110,height:40,translateY:12},{width:200}],width:140,
      material:'frosted',background:'#FFFFFF33',fallback:'#F7FAEF'},
      h(Stack,{testId:'child',width:12,height:12,translateX:15})))))
  assert.deepEqual(box(widget('plate')),[0,12,140,40])
  assert.deepEqual(box(widget('child')),[15,12,12,12])
  assert.equal(widget('plate').background,'#F7FAEF')
  assert.equal(widget('plate').backdrop,undefined)
})

test('materials | ordered layers do not intercept actions or relayout the page on a filter change', options, async t=>{
  const {next,root,host,scene,frames,pointer}=setup(t)
  host.sceneBackdrops=true
  host.sceneMutations=true
  let calls=0
  const under=h(Rect,{id:4,x:0,y:0,width:60,height:60,fill:'#994400',label:'under',onPress:()=>calls++})
  const over=h(Rect,{id:5,x:20,y:20,width:5,height:5,fill:'#FFFFFF'})
  const render=(sigma:number)=>root.render(h(Window,{title:'ordered'},
    h(SceneView,{testId:'board',width:60,height:60,viewBox:[0,0,60,60]},
      under,h(BackdropFilter,{x:0,y:0,width:60,height:60,backdrop:[blur({sigma})]}),
      over,h(BackdropFilter,{x:30,y:30,width:25,height:25,material:'frosted-dark'}))))
  await next('scene',()=>render(12))
  const first=scene('board')
  assert.deepEqual(first.backdrops?.map(b=>b.at),[1,2])
  assert.deepEqual(first.semantics.map(s=>s.id),[4])
  pointer(first)
  await next('scene',()=>render(20))
  const changed=scene('board')
  assert.equal(changed.bytes[4],6)
  assert.equal(changed.bytes.length,40)
  assert.deepEqual(changed.backdrops?.map(b=>b.sigma),[20,12])
  assert.equal(frames.length,1)
  pointer(first)
  pointer(changed)
  assert.equal(calls,2)
})

test('drag | a retained card translates only its subtree and connected paths, committing the actual release point', options, async t => {
  const env = memoryHost(t)
  env.resize(1140,740)
  const patches:DragPatch[] = []
  env.host.patchDrag = patch => patches.push(patch)
  const app = application(t,env)
  await env.next('frame',()=>app.start(Flowboard))
  const card = env.widget('card-c')
  const {token,x,y} = card
  const drag = (phase:'down'|'move'|'up',dx:number,dy:number) =>
    app.send({kind:'drag',token,phase,x:x+40+dx,y:y+25+dy})
  drag('down',0,0)
  const start = env.frames.length
  const measurements = env.measures.length
  for(let i=1;i<=30;i++) drag('move',i,-i)
  assert.equal(env.frames.length,start)
  assert.equal(env.measures.length,measurements)
  assert.equal(patches.length,30)
  const last = patches.at(-1)!
  assert.equal(last.dx,30)
  assert.equal(last.dy,-30)
  assert.ok(last.tokens.includes(token) && last.tokens.includes(env.widget('port-c-l').token))
  assert.ok(!last.tokens.includes(env.widget('card-a').token))
  assert.deepEqual(last.paths.map(p=>p.token),['edge-a-c','edge-b-c','edge-c-d'].map(id=>env.widget(id).token))
  drag('up',41,15)
  assert.equal(env.frames.length,start+1)
  assert.equal(env.widget('card-c').x,x+41)
  assert.equal(env.widget('card-c').y,y+15)
  app.send({kind:'button',token:env.widget('undo').token})
  assert.deepEqual(box(env.widget('card-c')),box(card))
  assert.equal(env.widget('undo').disabled,true)
})

test('drag | ordinary moves survive missing capability, failed patch, resize and a no-op cancel', options, async t => {
  const {host,root,frames,widget,next,rejected,resize} = setup(t)
  const events:string[] = []
  const controls = h(Window,{title:'Drag'},h(Stack,{absolute:true,dragLayer:'item',width:60,height:60},
    h(DragArea,{testId:'handle',width:60,height:60,
      preview:{layer:'item',minLeft:0,minTop:0,maxLeft:90,maxTop:90},onDrag:e=>events.push(e.phase)})))
  await next('frame',()=>root.render(controls))
  const token=widget('handle').token
  const drag=(phase:'down'|'move'|'cancel')=>root.input({kind:'drag',token,phase,x:phase==='move'?25:10,y:10})
  drag('down');drag('move');drag('cancel')
  assert.deepEqual(events.splice(0),['down','move','cancel'])
  host.patchDrag=()=>{throw Error('patch fault')}
  drag('down')
  await rejected(/patch fault/,()=>drag('move'))
  drag('cancel')
  assert.deepEqual(events.splice(0),['down','move','cancel'])
  let patches=0
  host.patchDrag=()=>{patches++}
  const start=frames.length
  drag('down');drag('move');drag('cancel')
  assert.equal(patches,1)
  assert.deepEqual(events.splice(0),['down','cancel'])
  assert.equal(frames.length,start+1)
  assert.equal(frames.at(-1),frames.at(-2))
  drag('down');drag('move')
  resize(480,360)
  root.resize(()=>{})
  drag('move');drag('cancel')
  assert.equal(patches,2)
  assert.deepEqual(events,['down','move','cancel'])
})

test('unified | nested JSX, intrinsic text and runtime resize through Rust PUI1', options, async t => {
  const env = memoryHost(t)
  const boot = application(t, env)
  await env.next('frame', () => boot.start(MeasuredWindow))
  assert.equal(env.frames.at(-1)!.title, '320×200')
  assert.ok(env.measures.some(m => m.text === '标题' && m.fontSize === 20 && m.weight === 600))
  assert.deepEqual(box(env.widget('column')), [0, 0, 320, 200])
  assert.deepEqual(box(env.widget('row')), [20, 10, 280, 40])
  assert.deepEqual(box(env.widget('title')), [20, 20, 21, 20])
  assert.deepEqual(box(env.widget('action')), [250, 20, 50, 20])
  assert.deepEqual(box(env.widget('stack')), [20, 55, 280, 135])
  assert.deepEqual(box(env.widget('caption')), [151.5, 114.5, 17, 16])
  assert.deepEqual(box(env.widget('badge')), [19, 59, 7, 8])
  const token = env.widget('action').token
  env.resize(500, 260)
  await env.next('frame', () => boot.send({kind: 'resize', width: 500, height: 260}))
  assert.equal(env.frames.at(-1)!.title, '500×260')
  assert.deepEqual(box(env.widget('action')), [430, 20, 50, 20])
  assert.deepEqual(box(env.widget('caption')), [241.5, 144.5, 17, 16])
  assert.equal(env.widget('action').token, token)
  boot.dispose()
  assert.equal(env.disposed(), 1)
})

function singleScene(id = 1, fill = '#ffb564', onPress = () => {}) {
  return h(Window, { title: 'Static', align: 'center', justify: 'center' },
    h(SceneView, { testId: 'one', width: 160, height: 80, viewBox: [0, 0, 80, 40] },
      h(Rect, { key: id, id, x: 10, y: 10, width: 20, height: 20, fill, label: '操作', onPress })))
}
const StaticApp = memo(() => singleScene()) // no useViewport subscriber

test('scene | a rect-only update retains the widget layout and sends one put, resize relayouts',options,async t=>{
  const {host,root,next,scene,resize,frames,pointer}=setup(t)
  host.sceneMutations=true
  let layouts=0,pressed=0
  const layout=host.core.layout
  host.core.layout=(input,output)=>{layouts++;return layout(input,output)}
  const board=(x:number,w:number)=>h(Window,{title:'Retained'},h(SceneView,{
    testId:'one',width:w,height:80,viewBox:[0,0,120,40]},
    h(Rect,{id:1,x:0,y:0,width:10,height:10,fill:'#ffbe9b'}),
    h(Rect,{id:2,x,y:0,width:25,height:25,fill:'#ffca60',label:'test',onPress:()=>{pressed=x}})))
  await next('scene',()=>root.render(board(10,160)))
  assert.equal(scene('one').bytes.length,100)
  await next('scene',()=>root.render(board(30,160)))
  assert.equal(scene('one').bytes.length,72)
  assert.equal(layouts,1)
  assert.equal(frames.length,1)
  pointer(scene('one'),35,35)
  assert.equal(pressed,30)
  await next('scene',()=>root.render(board(30,170)))
  assert.equal(scene('one').bytes.length,40)
  assert.equal(layouts,2)
  resize(510,260)
  await next('frame',()=>root.resize(()=>{}))
  assert.equal(layouts,3)
})

test('unified | resize relayouts a memoized app without redrawing its unchanged scene', options, async t => {
  const env = memoryHost(t)
  const boot = application(t, env)
  await env.next('scene', () => boot.start(StaticApp))
  const token = env.widget('one').token
  assert.deepEqual(box(env.widget('one')), [80, 60, 160, 80])
  env.resize(640, 480)
  boot.send({ kind: 'resize', width: 640, height: 480 })
  await flush()
  await flush()
  assert.deepEqual(box(env.widget('one')), [240, 200, 160, 80])
  assert.equal(env.widget('one').token, token)
  assert.equal(env.scenes.length, 1)
})

test('unified | disposal before async host resolution releases the late host without mounting', options, async t => {
  const env = memoryHost(t)
  let deliver!: (host: Host) => void
  const pendingHost = new Promise<Host>(resolve => { deliver = resolve })
  const boot = application(t, env, () => pendingHost)
  boot.start(StaticApp)
  boot.dispose()
  deliver(env.host)
  await flush()
  await flush()
  assert.equal(env.disposed(), 1)
  boot.dispose()
  assert.equal(env.disposed(), 1)
  assert.equal(env.frames.length, 0)
  assert.equal(env.scenes.length, 0)
})

for (const failure of ['invalid content', 'presentation after Applied']) {
  test('unified | ' + failure + ' cannot retire an ID from the last active scene', options, async t => {
    const { host, root, next, scene, scenes, pointer, rejected } = setup(t)
    const calls: string[] = []
    await next('scene', () => root.render(singleScene(1, '#ffb564', () => { calls.push('original') })))
    const before = scene('one')
    pointer(before)
    const valid = failure === 'presentation after Applied'
    const present = host.present
    let attempts = 0
    host.present = (_token, data) => {
      attempts++
      assert.deepEqual(ids(data), [2])
      throw Error('drawing failed')
    }
    await rejected(valid ? /rejected \(4\).*drawing failed/ : /rejected \(1\)/, () =>
      root.render(singleScene(2, valid ? '#abcdef' : 'invalid')))
    assert.equal(attempts, valid ? 1 : 0)
    assert.equal(scenes.length, 1)
    host.present = present
    await next('scene', () => root.render(singleScene(1, '#a4dac4', () => { calls.push('restored') })))
    const restored = scene('one')
    assert.equal(restored.view, before.view)
    assert.deepEqual(ids(restored), [1])
    pointer(before)
    pointer(restored)
    assert.deepEqual(calls, ['original', 'restored'])
  })
}

test('unified | keyed controls retain identity and dispatch the committed closure', options, async t => {
  const { frames, widget, next, root, button } = setup(t)
  const calls: string[] = []
  const render = (tag: string, ids: string[]) => next('frame', () =>
    root.render(h(Buttons, { tag, ids, log: entry => calls.push(entry) })))
  await render('1/', ['a', 'b', 'c', 'remove', 'off'])
  button('b')
  const old = Object.fromEntries(['a', 'b', 'c', 'remove', 'off'].map(id => [id, widget(id).token]))
  const order = ['c', 'a', 'insert', 'off', 'b']
  await render('2/', order)
  assert.deepEqual(frames.at(-1)!.nodes.filter(n => n.kind === 'button').map(n => n.testId), order)
  for (const id of ['a', 'b', 'c', 'off']) assert.equal(widget(id).token, old[id])
  assert.ok(!Object.values(old).includes(widget('insert').token))
  root.input({ kind: 'button', token: old.remove })
  button('off')
  button('b')
  button('insert')
  assert.deepEqual(calls, ['1/b', '2/b', '2/insert'])
})

test('unified | modal rejects events to background fields, buttons and scenes', options, async t => {
  const { root, frames, next, scene, button, widget, pointer } = setup(t)
  const calls: string[] = []
  const render = (modal: boolean) => next('scene', () =>
    root.render(h(Controls, { modal, log: entry => calls.push(entry) })))
  function interact(name: string) {
    button(name + '-button')
    root.input({ kind: 'input', token: widget(name + '-input').token, value: '中文' })
    pointer(scene(name))
  }
  await render(true)
  assert.ok(frames.at(-1)!.modal)
  assert.equal(widget('base').modal, false)
  assert.equal(widget('dialog').modal, true)
  interact('base')
  interact('dialog')
  const hidden = scene('dialog')
  root.input({ kind: 'key', key: 'Escape' })
  assert.deepEqual(calls, ['dialog-button', 'dialog:中文', 'dialog:9', 'Escape'])
  await render(false)
  assert.equal(frames.at(-1)!.modal, false)
  calls.length = 0
  pointer(hidden)
  interact('base')
  assert.deepEqual(calls, ['base-button', 'base:中文', 'base:9'])
})

test('unified | hit order, pointer capture, keyboard, accessibility and stale replies', options, async t => {
  const { root, next, scene, pointer } = setup(t)
  const calls: string[] = []
  const render = (moved: boolean) => next('scene', () =>
    root.render(h(Controls, { moved, log: value => calls.push(value) })))
  await render(false)
  const before = scene('base')
  assert.deepEqual(ids(before), [7, 9])
  assert.deepEqual(before.semantics.map(s => s.label), ['后', '前'])
  pointer(before)
  pointer(before, 15, 3) // release on another rectangle
  pointer(before, 49)    // outside both
  await render(true)
  const after = scene('base')
  assert.equal(after.view, before.view)
  assert.ok(after.revision > before.revision)
  pointer(before)
  pointer(after)
  pointer(after, 60)
  for (const source of [2, 3] as const) {
    root.input({ ...before, kind: 'press', token: after.view, source, id: 7 })
    root.input({ ...after, kind: 'press', token: after.view, source, id: 9 })
  }
  assert.deepEqual(calls, ['base:9', 'base:7', 'base:9', 'base:9', 'base:9'])
  await next('scene', () => root.input({ kind: 'retry', token: after.view }))
  const reconnected = scene('base')
  assert.notEqual(reconnected.session, after.session)
  assert.equal(reconnected.revision, 1)
  calls.length = 0
  pointer(before) // same revision, different session
  pointer(reconnected)
  assert.deepEqual(calls, ['base:7'])
})

function pending() {
  let resolve!: () => void
  const wait = new Promise<void>(release => { resolve = release })
  return { wait, resolve }
}

for (const transition of [false, true]) {
  test('unified | Suspense ' + (transition ? 'keeps existing content during transition' : 'restores retained IDs after fallback'),
    options, async t => {
      const { next, scenes, root, button, pointer, scene } = setup(t)
      const ready = pending(), attempted = pending()
      const calls: string[] = []
      await next('scene', () => root.render(h(AsyncLayer, {
        gate: { wait: ready.wait, attempted: attempted.resolve }, transition, log: value => calls.push(value),
      })))
      const first = scene('board')
      assert.deepEqual(ids(first), [7, 9])
      if (transition) {
        button('load')
        await attempted.wait
        await flush()
        assert.equal(scenes.length, 1)
        pointer(first)
      } else {
        await next('scene', () => button('load'))
        assert.deepEqual(ids(scene('board')), [7, 11])
        pointer(first) // old version should be inert
        pointer(scene('board'))
      }
      const previous = scene('board')
      await next('scene', ready.resolve)
      const current = scene('board')
      assert.deepEqual(ids(current), [7, 9])
      assert.equal(current.view, first.view)
      if (!transition) assert.notEqual(current.session, first.session)
      if (transition) assert.ok(scenes.every(p => !ids(p).includes(11)))
      pointer(previous)
      pointer(first)
      pointer(current)
      assert.deepEqual(calls, [transition ? 'original' : 'fallback', 'ready'])
    })
}

test('unified | repeated urgent suspensions can remount the same fallback ID in a new session',
  options, async t => {
    const { next, root, button, pointer, scene } = setup(t)
    const first = pending(), second = pending()
    const calls: string[] = []
    await next('scene', () => root.render(h(AsyncLayer, {
      gate: { wait: first.wait, attempted() {} }, second: { wait: second.wait, attempted() {} },
      transition: false, log: value => calls.push(value),
    })))
    const stale: Presentation[] = []
    for (const gate of [first, second]) {
      const live = scene('board')
      await next('scene', () => button('load'))
      const loading = scene('board')
      assert.deepEqual(ids(loading), [7, 11])
      assert.equal(loading.view, live.view)
      for (const previous of stale) pointer(previous)
      pointer(loading)
      await next('scene', gate.resolve)
      const revealed = scene('board')
      assert.deepEqual(ids(revealed), [7, 9])
      assert.equal(revealed.view, live.view)
      assert.notEqual(revealed.session, loading.session)
      stale.push(live, loading)
      for (const previous of stale) pointer(previous)
      pointer(revealed)
    }
    assert.deepEqual(calls, ['fallback', 'ready', 'fallback', 'ready'])
  })

test('unified | disposal releases slots and ignores late suspense work', options, async t => {
  const { host, next, frames, scenes, root, button, pointer } = setup(t)
  const calls: string[] = []
  const ready = pending(), attempted = pending()
  await next('scene', () => root.render(h(AsyncLayer, {
    gate: { wait: ready.wait, attempted: attempted.resolve }, transition: true, log: value => calls.push(value),
  })))
  button('load')
  await attempted.wait
  const count = frames.length
  root.dispose()
  root.dispose()
  ready.resolve()
  root.render(h(MeasuredWindow))
  button('load')
  pointer(scenes[0])
  await flush()
  assert.deepEqual(calls, ['cleanup'])
  assert.equal(frames.length, count)
  assert.equal(scenes.length, 1)
  const slots = Array.from({length: 8}, (_, i) => host.core.create(200, i + 1))
  try { assert.ok(slots.every(slot => slot > 0), 'all C++ view slots should be free') }
  finally { slots.forEach(slot => host.core.destroy(slot)) }
})
