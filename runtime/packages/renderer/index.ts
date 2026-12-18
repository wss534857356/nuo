import type { ReactNode } from 'react'
import type { Controller, Scene, RectSpec, SceneBackdrop } from '@nuo/protocol'
import { sceneBackdrop } from './backdrop.ts'
import { createMotion } from './motion.ts'
import { createController, Rejection, sameBackdrops } from '@nuo/protocol'
import type { Host, HostEvent } from '@nuo/protocol/host'
import { createRenderer, type TreeNode } from './reconciler.ts'
import { compute, rememberWidgets, type Result } from './layout.ts'
import { startPreview } from './drag.ts'
export { compute } from './layout.ts'
export type { TreeNode } from './reconciler.ts'

const reconciler = createRenderer()

export function mountRenderer(host: Host) {
  const motion=createMotion(host)
  let active:Result | undefined
  let tree:TreeNode | undefined
  let sameWidgets:ReturnType<typeof rememberWidgets> | undefined
  let textEpoch=0
  let preview:ReturnType<typeof startPreview>
  function endPreview() {
    preview?.end()
    preview=undefined
  }
  let session=0
  const surfaces = new Map<number,ReturnType<typeof open>>()
  const report = (err:unknown) => host.report(err instanceof Error?err.message:String(err))
  function open(token:number) {
    const connect = ():Controller => createController({
      core:host.core, nextSession:()=>++session, view:token,
      sceneMutations:host.sceneMutations,
      timeoutMs:host.sceneTimeoutMs,
      error:err=>{last=undefined;report(err)},
      prepare:(data,current)=>host.preparePresent?.(token,data,current) ?? (()=>host.present(token,data)),
    })
    let controller=connect()
    const owners=new Map<number,number>()
    let visible=new Set<number>()
    let last:Scene | undefined
    return {
      controller:()=>controller,
      update(node:TreeNode) {
        const children=node.children.filter(n=>!n.hidden)
        const viewBox=node.props.viewBox as Scene['viewBox']
        if(last && !last.backdrops?.length && viewBox.every((v,i)=>v===last!.viewBox[i]) &&
           last.rects.length===children.length && children.every((child,i)=>Object.is(child.props,last!.rects[i]))) return
        let reveal=false
        const ids=new Set<number>()
        const rects:RectSpec[]=[], tokens:number[]=[], backdrops:SceneBackdrop[]=[]
        for (const child of children) {
          if(child.type==='backdrop' && !child.children.length) {
            if(!host.sceneBackdrops) throw Error('Host does not support scene backdrops')
            backdrops.push(sceneBackdrop(child.props,rects.length))
            continue
          }
          if(child.type!=='rect' || child.children.length) throw Error('SceneView accepts only Rect and BackdropFilter leaves')
          const rect=child.props as unknown as RectSpec
          if(ids.has(rect.id)) throw new Rejection(1,'duplicate rectangle ID')
          ids.add(rect.id)
          const owner=owners.get(rect.id)
          if(owner!==undefined && !visible.has(rect.id)) {
            if(owner!==child.token) throw new Rejection(1,'retired rectangle ID')
            reveal=true
          }
          rects.push(rect)
          tokens.push(child.token)
        }
        // Material descriptors are normalized values, so equal styles need
        // not trigger another blur when a toolbar or sibling changes.
        if(!reveal && last && backdrops.length && sameBackdrops(last.backdrops,backdrops) &&
           viewBox.every((v,i)=>v===last!.viewBox[i]) && rects.length===last.rects.length &&
           rects.every((r,i)=>r===last!.rects[i])) return
        if(owners.size+rects.reduce((n,r)=>n+Number(!owners.has(r.id)),0)>16384)
          throw new Rejection(3,'view ID capacity exceeded')
        if(reveal) {
          controller.dispose()
          controller=connect()
          // ID retirement is per session. Validate every sibling before the
          // switch, then let a later Suspense fallback mount afresh.
        }
        last={viewBox,rects,...(backdrops.length ? {backdrops} : {})}
        controller.submit(last,()=>{
          if(reveal) owners.clear()
          visible=ids
          rects.forEach((rect,i)=>owners.set(rect.id,tokens[i]))
        })
      },
      dispose() {controller.dispose(); owners.clear(); last=undefined},
    }
  }
  function renderScene(node:TreeNode) {
    let surface = surfaces.get(node.token)
    if (!surface) { surface=open(node.token); surfaces.set(node.token,surface) }
    surface.update(node)
  }
  function release(token:number) {
    surfaces.get(token)?.dispose()
    surfaces.delete(token)
  }
  function publish(roots:TreeNode[]){
    if(roots.length!==1 || roots[0].type!=='window') throw Error('Expected one Window at the application root')
    const {width,height} = host.viewport()
    const epoch=host.textEpoch?.()??0
    if(active && !preview && epoch===textEpoch && sameWidgets?.(roots[0],width,height)) {
      // Rect updates never change intrinsic widget sizes. Retain the live
      // controls, their bindings and layout while publishing the new scene.
      for(const node of active.scenes) {
        try {renderScene(node)} catch(e){report(e)}
      }
      return
    }
    const next=compute(host,roots[0],width,height)
    // A full commit supersedes temporary transforms, even during a gesture.
    // Subsequent moves can still use the application's normal onDrag path.
    endPreview()
    motion.commit(next.frame,next.motion)
    tree=roots[0]
    active=next
    textEpoch=epoch
    sameWidgets=host.sceneMutations && next.scenes.length ? rememberWidgets(tree,width,height) : undefined
    const live=new Set(next.scenes.map(node=>node.token))
    for(const token of surfaces.keys()) if(!live.has(token)) release(token)
    for(const node of next.scenes) {
      try {renderScene(node)} catch(e){report(e)}
    }
  }
  const root = reconciler(publish,report)
  return {
    render(node:ReactNode){root.render(node)},
    resize(notify:()=>void) {
      const previous=active
      root.event(notify)
      // A memoized component without a viewport subscription may skip React
      // entirely. Its retained tree still needs a new PUI1 layout pass.
      if (tree && previous===active) {
        try {publish([tree])} catch(e){report(e)}
      }
    },
    input(event:HostEvent){
      if (!active) return
      const {listeners,scenes,onKey,frame}=active
      if (event.kind==='drag') {
        const {token,x,y,phase}=event
        if (!Number.isFinite(x) || !Number.isFinite(y)) return
        const listener = listeners.get(token)
        if (!listener?.onDrag) return
        if (preview && preview.token===token && phase==='move') {
          try {preview.move(x,y);return} catch(e) {report(e)}
        }
        // Also restore presentation if the action is a no-op in React.
        const restore = preview && (token===preview.token || phase==='down')
        if (restore) endPreview()
        root.event(()=>listener.onDrag!({x,y,phase}))
        if (restore && active?.frame===frame) motion.commit(frame,active.motion)
        if (phase==='down' && tree) {
          const config = active?.listeners.get(token)?.preview
          if (config) try {preview=startPreview(host,tree,event,config)} catch(e) {report(e)}
        }
        return
      }
      root.event(()=>{
        switch(event.kind) {
          case 'button': return listeners.get(event.token)?.onPress?.()
          case 'input': return listeners.get(event.token)?.onChangeText?.(event.value)
          case 'key': return onKey?.(event.key)
          case 'retry':
            for(const scene of scenes) if(event.token===undefined || event.token===scene.token) {
              release(scene.token)
              try {renderScene(scene)} catch(e){report(e)}
            }
            return
          case 'press': {
            const s=surfaces.get(event.token)?.controller()
            if (!s || frame.modal && !frame.nodes.some(w=>w.token===event.token && w.modal)) return
            if(event.source===1) {
              if(event.x===undefined || event.y===undefined) return
              const down=s.hit(event.downX??event.x,event.downY??event.y)
              if(down && down===s.hit(event.x,event.y)) s.press(event,down,1)
            } else if(event.id) s.press(event,event.id,event.source)
            return
          }
        }
      })
    },
    dispose(){motion.dispose();endPreview();active=undefined;tree=undefined;sameWidgets=undefined;for(const token of surfaces.keys()) release(token);root.dispose()},
  }
}
