import * as React from 'react'
import * as jsx from 'react/jsx-runtime'
import * as components from '@nuo/components'
import { mountRenderer } from '@nuo/renderer'
import { useServices, useViewport, Platform, type Services } from './index.tsx'
import type { Host, HostEvent, AppMeta } from './host.ts'

type Events = (event:HostEvent)=>void
type HostFactory = (events:Events,meta:AppMeta)=>Host|Promise<Host>
export function install(factory:HostFactory, fail:(e:unknown)=>void) {
  let send:Events=()=>{}
  let dispose=()=>{}
  let started=false
  let closed=false
  const forward:Events=e=>send(e)
  function mount(host:Host, App:React.ComponentType){
    if(closed){host.dispose();return}
    const wakes=new Set<()=>void>()
    const listeners=new Set<()=>void>()
    const services:Services={
      now:()=>host.now(),load:()=>host.load(),save:v=>host.save(v),ring:()=>host.ring(),
      scheduleBell:d=>host.scheduleBell(d),report:m=>host.report(m),
      onWake(fn){wakes.add(fn);return ()=>{wakes.delete(fn)}},
    }
    let size=host.viewport()
    const env={
      services,get:()=>size,
      subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}},
    }
    const root=mountRenderer(host)
    function draw(){
      root.render(React.createElement(Platform.Provider,{value:env},React.createElement(App)))
    }
    send=e=>{
      if(e.kind==='resize'){
        size={width:e.width,height:e.height}
        root.resize(()=>listeners.forEach(fn=>fn()))
      } else if(e.kind==='wake') wakes.forEach(fn=>fn())
      else root.input(e)
    }
    dispose=()=>{
      send=()=>{}
      root.dispose()
      host.dispose()
      wakes.clear()
      listeners.clear()
    }
    draw()
  }
  function start(App:React.ComponentType,meta:AppMeta) {
    if (closed) return
    if (started) throw Error('Only one application per host')
    started=true
    try {
      if ((meta.api ?? 1) !== 1) throw Error('Incompatible app API '+meta.api)
      const host=factory(forward,meta)
      if('then' in host) void host.then(ready=>mount(ready,App)).catch(e=>{if (!closed) fail(e)})
      else mount(host,App)
    } catch(e) {fail(e)}
  }
  // The app imports only these public modules. React and the renderer run
  // together in the host and share a single React instance.
  const api=Object.freeze({
    React,jsx,components,runtime:Object.freeze({useServices,useViewport}),start,
  })
  // Existing API 1 bundles still resolve globalThis.Paper. Keep one runtime.
  Object.assign(globalThis,{Nuo:api,Paper:api})
  return {send:forward,dispose(){
    if (closed) return
    closed=true
    dispose()
  }}
}
