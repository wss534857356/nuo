import { layoutPacket, type LayoutRecord } from '@paper/protocol'
import type { Host, Widget, HostFrame } from '@paper/protocol/host'
import type { DragEvent, DragPreview, Layout, WindowProps } from '@paper/components'
import type { TreeNode } from './reconciler.ts'

type Item = {node:TreeNode; widget:Widget}
type Listener = {onPress?:()=>void; onChangeText?:(value:string)=>void; onDrag?:(e:DragEvent)=>void; preview?:DragPreview}
export type Result = {
  frame:HostFrame
  scenes:TreeNode[]
  listeners:Map<number,Listener>
  onKey:WindowProps['onKey']
}

const kind = {row:1,column:2,stack:3,window:2,scene:0,input:0,text:0,button:0,image:0,path:0,drag:0} as const
const align = {start:0,center:1,end:2,stretch:3}
const justify = {start:0,center:1,end:2,'space-between':3}
function expand(p:Layout['padding']=0) {
  if(typeof p==='number') return [p,p,p,p]
  return p.length === 2 ? [p[0],p[1],p[0],p[1]] : p
}

// Serialize data only. Event closures and React children never enter host packets.
const published = [
  'background','endColor','color','borderColor','borderWidth','radius','opacity',
  'fontSize','weight','textAlign','shadow','shadowY','testId','label','text',
  'placeholder','maxLength','numeric','disabled','selected','icon','iconSize',
  'iconFill','src','pixelated','showIds','grid','live','d','strokeWidth','fill','cursor'
]
export function compute(host:Host, root:TreeNode, width:number, height:number): Result {
  const items:Item[] = []
  const records:LayoutRecord[] = []
  const scenes:TreeNode[] = []
  const listeners:Result['listeners'] = new Map()
  const tests = new Set<string>()
  let hasDialog = false
  function visit(node:TreeNode, parent:number, modal:boolean, depth:number) {
    if(node.hidden) return
    if(depth>128 || items.length>=4096) throw Error('PUI1 layout tree exceeds capacity')
    if (!Object.hasOwn(kind,node.type) || (parent>=0 && node.type==='window'))
      throw Error('Unexpected '+node.type+' in UI tree')
    const name = node.type as keyof typeof kind
    const p = node.props as Layout & Listener & Partial<Widget>
    const container = kind[name]
    const index = items.length
    const token = node.token
    const widget:Widget = {
      kind:container?'box':name as Widget['kind'], token, x:0, y:0, width:0, height:0,
      modal:modal || !!p.modal,
    }
    for (const key of published) {
      const v=node.props[key]
      if (v===undefined) continue
      if (!['string','boolean','number'].includes(typeof v) || (typeof v==='number' && !Number.isFinite(v)))
        throw Error('Invalid '+key+' on '+node.type)
      Object.assign(widget,{[key]:v})
    }
    if (p.testId) {
      if (tests.has(p.testId)) throw Error('Duplicate testId '+p.testId)
      tests.add(p.testId)
    }
    const intrinsic = measure(host,widget,p)
    records.push({
      ...p, id:token, parent, container, padding:expand(p.padding),
      align:align[p.align??'start'], justify:justify[p.justify??'start'],
      intrinsicWidth:intrinsic.width, intrinsicHeight:intrinsic.height,
    })
    items.push({node,widget})
    if (widget.modal) hasDialog = true
    if (container) {
      for (const child of node.children) visit(child,index,widget.modal!,depth+1)
    } else if (name==='scene') {
      scenes.push(node)
    } else if (node.children.length) throw Error(name+' must be a leaf')
  }
  visit(root,-1,false,1)
  const input = layoutPacket(records,width,height)
  const bytes = new Uint8Array(items.length*16)
  const code = host.core.layout(input, bytes)
  if(code) throw Error('C++ pui_layout rejected the tree (status '+code+')')
  const positions = new DataView(bytes.buffer)
  const nodes = items.map(({node,widget},i) => {
    const read = (n:number)=>positions.getFloat32(i*16+n*4,true)
    Object.assign(widget,{x:read(0),y:read(1),width:read(2),height:read(3)})
    if(!widget.disabled && (!hasDialog || widget.modal)) {
      const {onPress,onChangeText,onDrag,preview}=node.props as Listener
      if(onPress || onChangeText || onDrag) listeners.set(node.token,{onPress,onChangeText,onDrag,preview})
    }
    return widget
  })
  const settings = root.props as unknown as WindowProps
  return {
    frame:{title:settings.title, nodes, modal:hasDialog, progress:settings.progress, paused:settings.paused},
    scenes,listeners,onKey:settings.onKey,
  }
}

function measure(host:Host, w:Widget, p:Layout) {
  if (p.width!==undefined && p.height!==undefined || w.kind==='box' || w.kind==='scene' || w.kind==='image')
    return {width:0,height:0}
  const fontSize=w.fontSize??16
  const size=host.measure({text:w.text||w.placeholder||'',weight:w.weight??400,fontSize})
  const icon=w.icon||w.src ? (w.iconSize??20) : 0
  const width=Math.ceil(size.width)+(icon?icon+(w.text?8:0):0)
  if (w.kind==='button') return {width: Math.max(40,width+28), height:Math.max(40,size.height+12)}
  if (w.kind==='input') return {width:160,height:Math.max(40,size.height+12)}
  return {width,height:Math.ceil(size.height)}
}
