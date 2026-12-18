import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { transformSync } from 'esbuild'
import { createElement as h, useState } from 'react'
import { fromWasm } from '@nuo/core'
import { mountRenderer } from '@nuo/renderer'
import type { Host, HostFrame } from '@nuo/protocol/host'

const hook = registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const { code } = transformSync(readFileSync(new URL(url), 'utf8'), { loader:'tsx', format:'esm', jsx:'automatic' })
    return { format:'module', source:code, shortCircuit:true }
  },
})
const { Window, TextArea, TextInput, TextField } = await import('@nuo/components')
hook.deregister()

test('TextArea uses a stable native input, without laying out the document as static Text', {timeout:5000}, async t => {
  const events = new EventEmitter()
  const host:Host = {
    core:fromWasm(readFileSync(new URL('../../build/unified/scene.wasm', import.meta.url))),
    viewport:()=>({width:420,height:260}), render:frame=>events.emit('frame',frame),
    measure({text}) { assert.equal(text,'single'); return {width:45,height:20} },
    now:()=>0, load:()=>'', save(){}, ring(){}, scheduleBell(){}, present(){}, dispose(){},
    report:message=>events.emit('error',Error(message)),
  }
  const root = mountRenderer(host)
  t.after(()=>root.dispose())
  function Form(){
    const [value,setValue] = useState('第一行\r\n第二行')
    return h(Window, {title:'form',align:'start'},
      h(TextArea, {value,onChangeText:setValue,placeholder:'Notes',maxLength:2000}),
      h(TextInput, {value,onChangeText:setValue,multiline:true,width:300,height:64}),
      h(TextField, {value:'single',onChangeText:setValue}))
  }
  async function draw(run:()=>void) {
    const ready = once(events,'frame',{signal:t.signal})
    run()
    return ((await ready)[0] as HostFrame).nodes
  }
  const [,area,other,single] = await draw(()=>root.render(h(Form)))
  assert.deepEqual([area.kind,area.multiline,area.text,area.placeholder,area.maxLength],
    ['input',true,'第一行\n第二行','Notes',2000])
  assert.deepEqual([area.width,area.height,other.width,other.height],[240,104,300,64])
  assert.deepEqual([single.width,single.height,single.multiline],[160,40,undefined])
  const value = '你好 👋\n'.repeat(100)
  const [,updated,mirror,after] = await draw(()=>root.input({kind:'input',token:area.token,value}))
  assert.deepEqual([updated.text,mirror.text,updated.paragraph],[value,value,undefined])
  assert.deepEqual([updated.token,updated.height,after.y],[area.token,104,single.y])
})
