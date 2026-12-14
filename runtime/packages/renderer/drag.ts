import { dragPacket, dragOutput, type DragConnection, type DragPreview } from '@paper/protocol'
import type { Host, HostEvent } from '@paper/protocol/host'
import type { TreeNode } from './reconciler.ts'

type Pointer = Extract<HostEvent,{kind:'drag'}>

// Resolve references only after the down commit. Selection can insert a ring
// or move the whole layer in paint order. Capture those exact host tokens.
export function startPreview(host:Host, tree:TreeNode, down:Pointer, preview:DragPreview) {
  const core = host.core.drag
  if (!core || !host.patchDrag) return
  const {layer} = preview
  const tokens:number[] = [], paths:number[] = []
  const edges:DragConnection[] = []
  let origin:{x:number;y:number}|undefined
  function visit(node:TreeNode, moving:boolean) {
    if (node.hidden) return
    if (node.type==='stack' && node.props.dragLayer===layer) {
      if (origin || !node.props.absolute) throw Error('Expected one absolute drag layer '+layer)
      origin = {x:Number(node.props.left??0),y:Number(node.props.top??0)}
      moving = true
    }
    if (moving) tokens.push(node.token)
    if (node.type==='path') {
      const edge = node.props.connection as DragConnection|undefined
      if (edge && (edge.from.layer===layer || edge.to.layer===layer)) {
        if (moving) throw Error('A connector must be outside its moving layer')
        paths.push(node.token)
        edges.push(edge)
      }
    }
    // Rect children are drawn inside a single SceneView host widget.
    if (node.type!=='scene') for (const child of node.children) visit(child,moving)
  }
  visit(tree,false)
  if (!origin || !tokens.includes(down.token)) throw Error('Missing drag layer for source '+down.token)
  const input = dragPacket(preview,origin,down,edges)
  const output = dragOutput(tokens,paths)
  const code = core.begin(input)
  if (code) throw Error('pdg_begin rejected preview (status '+code+')')
  return {
    token:down.token,
    move(x:number,y:number) {
      const status = core.move(x,y,output.bytes)
      if (status) throw Error('pdg_move failed (status '+status+')')
      host.patchDrag!(output.patch())
    },
    end() {core.end()},
  }
}
