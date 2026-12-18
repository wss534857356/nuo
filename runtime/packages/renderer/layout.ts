import { layoutPacket, type LayoutRecord } from '@nuo/protocol'
import type { Host, Widget, HostFrame } from '@nuo/protocol/host'
import type { DragEvent, DragPreview, Layout, TextProps, WindowProps } from '@nuo/components'
import type { TreeNode } from './reconciler.ts'
import { paragraphFor } from './paragraph.ts'
import { pretextParagraph } from './pretext.ts'
import { resolveBackdrop } from './backdrop.ts'
import { motionPlan, type MotionPlan } from './motion.ts'

type Item = {node:TreeNode; widget:Widget}
type Listener = {onPress?:()=>void; onChangeText?:(value:string)=>void; onDrag?:(e:DragEvent)=>void; preview?:DragPreview}
export type Result = {
  motion: MotionPlan[]
  frame:HostFrame
  scenes:TreeNode[]
  listeners:Map<number,Listener>
  onKey:WindowProps['onKey']
}

// A SceneView is a leaf for widget layout. Remember only the host properties,
// never its React children. A changed token, parent, order, listener or style
// still requires the regular widget commit. Compare viewBox inside SceneView.
export function rememberWidgets(root:TreeNode,width:number,height:number) {
  const widgets:{node:TreeNode;parent:number;props:Record<string,unknown>}[]=[]
  function visit(node:TreeNode,parent:number,record:boolean):boolean {
    if(node.hidden) return true
    if(record) {
      const {children, ...props}=node.props
      if(node.type==='scene') delete props.viewBox
      widgets.push({node,parent,props})
    } else {
      const item=widgets[cursor++]
      if(!item || node!==item.node || parent!==item.parent) return false
      let count=0
      for(const key of Object.keys(node.props)) {
        if(key==='children' || key==='viewBox' && node.type==='scene') continue
        if(!Object.hasOwn(item.props,key) || !Object.is(node.props[key],item.props[key])) return false
        count++
      }
      if(count!==Object.keys(item.props).length) return false
    }
    if(node.type!=='scene')
      for(const child of node.children) if(!visit(child,node.token,record)) return false
    return true
  }
  let cursor=0
  visit(root,0,true)
  return (next:TreeNode,w:number,h:number)=>{
    cursor=0
    return w===width && h===height && visit(next,0,false) && cursor===widgets.length
  }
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
  'placeholder','maxLength','numeric','multiline','editText','disabled','selected','icon','iconSize',
  'iconFill','src','pixelated','showIds','grid','live','d','strokeWidth','fill','cursor'
]
export function compute(host:Host, root:TreeNode, width:number, height:number): Result {
  const motion:MotionPlan[]=[]
  const items:Item[] = []
  const records:LayoutRecord[] = []
  const paragraphs=new Map<number,ReturnType<typeof paragraphFor>>()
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
    const backdrop=resolveBackdrop(node.props)
    if (backdrop) {
      widget.background=host.widgetBackdrops ? backdrop.tint : backdrop.fallback
      if (host.widgetBackdrops) widget.backdrop=backdrop
    }
    if (p.testId) {
      if (tests.has(p.testId)) throw Error('Duplicate testId '+p.testId)
      tests.add(p.testId)
    }
    const padding=expand(p.padding)
    const text=node.props as Partial<TextProps>
    const multiline=name==='text' && (text.textEngine!==undefined || text.wrap!==undefined || text.maxLines!==undefined ||
      text.overflow!==undefined || text.lineHeight!==undefined || text.textAlign==='justify' ||
      /[\r\n\u2028\u2029]/.test(widget.text??''))
    if(multiline && text.textEngine!==undefined && text.textEngine!=='ptx1' && text.textEngine!=='pretext')
      throw Error('Unknown text engine')
    const prepare=text.textEngine==='ptx1'?paragraphFor:pretextParagraph
    const paragraph=multiline?prepare(host,widget,text,padding):undefined
    if(paragraph) paragraphs.set(index,paragraph)
    const intrinsic=paragraph ? {width:paragraph.naturalWidth,height:paragraph.lineHeight} : measure(host,widget,p)
    records.push({
      ...p, id:token, parent, container:paragraph?4:container, padding,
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
    // The widgets of a subtree are contiguous in paint order. Keep the
    // parent links out of the legacy PUI1 and the native control schema.
    const {translateX,translateY,transition,motion:spec}=node.props
    if (translateX!==undefined || translateY!==undefined || spec || transition)
      motion.push(motionPlan(node.props,token,items.slice(index).map(item=>item.widget.token)))
  }
  visit(root,-1,false,1)
  const bytes = new Uint8Array(items.length*16)
  const positions = new DataView(bytes.buffer)
  function layout(){
    const code=host.core.layout(layoutPacket(records,width,height),bytes)
    if(code) throw Error('C++ pui_layout rejected the tree (status '+code+')')
  }
  layout()
  // Horizontal allocation in PUI1 is independent of height. A single
  // feedback pass therefore suffices even for nested, auto-sized parents.
  let reflow=false
  for(const [index,prepared] of paragraphs){
    const record=records[index]
    const result=prepared.layout(positions.getFloat32(index*16+8,true))
    items[index].widget.paragraph=result
    const height=result.lineHeight*result.lines.length
    if(record.height===undefined && record.intrinsicHeight!==height){
      record.intrinsicHeight=height
      reflow=true
    }
  }
  if(reflow) layout()
  const nodes = items.map(({node,widget},i) => {
    const read = (n:number)=>positions.getFloat32(i*16+n*4,true)
    Object.assign(widget,{x:read(0),y:read(1),width:read(2),height:read(3)})
    if(widget.paragraph){
      const {padding}=records[i]
      if(widget.paragraph.lines.length*widget.paragraph.lineHeight+padding[0]+padding[2]>widget.height+1e-4){
        const limited=paragraphs.get(i)!.layout(widget.width,widget.height)
        widget.paragraph=limited.truncated?limited:{...limited,truncated:true}
      }
    }
    if(!widget.disabled && (!hasDialog || widget.modal)) {
      const {onPress,onChangeText,onDrag,preview}=node.props as Listener
      if(onPress || onChangeText || onDrag) listeners.set(node.token,{onPress,onChangeText,onDrag,preview})
    }
    return widget
  })
  const settings = root.props as unknown as WindowProps
  return {
    frame:{title:settings.title, nodes, modal:hasDialog, progress:settings.progress, paused:settings.paused,
      ...(settings.scrollable ? {scrollable:true} : {})},
    motion,scenes,listeners,onKey:settings.onKey,
  }
}

function measure(host:Host, w:Widget, p:Layout) {
  if (p.width!==undefined && p.height!==undefined || w.kind==='box' || w.kind==='scene' || w.kind==='image')
    return {width:0,height:0}
  // Text wrapping and scrolling stay local to the native editor. Typing into
  // an arbitrarily long document never requires measuring it for layout.
  if (w.kind==='input' && w.multiline) return {width:240,height:104}
  const fontSize=w.fontSize??16
  const size=host.measure({text:w.text||w.placeholder||'',weight:w.weight??400,fontSize})
  const icon=w.icon||w.src ? (w.iconSize??20) : 0
  const width=Math.ceil(size.width)+(icon?icon+(w.text?8:0):0)
  if (w.kind==='button') return {width: Math.max(40,width+28), height:Math.max(40,size.height+12)}
  if (w.kind==='input') return {width:160,height:Math.max(40,size.height+12)}
  return {width,height:Math.ceil(size.height)}
}
