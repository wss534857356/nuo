// PUI1. One preorder snapshot in and four f32 values out per node.
export type LayoutRecord = {
  id:number; parent:number; container:0|1|2|3|4; absolute?:boolean
  width?:number; height?:number; flex?:number; padding:readonly number[]
  gap?:number; align:number; justify:number; left?:number; top?:number
  intrinsicWidth:number; intrinsicHeight:number
  minWidth?:number; minHeight?:number; maxWidth?:number; maxHeight?:number
}
export function layoutPacket(nodes:LayoutRecord[], width:number, height:number) {
  if (!nodes.length || nodes.length > 4096) throw Error('PUI1 requires 1–4096 nodes')
  const bytes = new Uint8Array(16 + nodes.length * 88)
  const view = new DataView(bytes.buffer)
  view.setUint32(0,0x31495550,true)
  view.setUint32(4,nodes.length,true)
  view.setFloat32(8,width,true)
  view.setFloat32(12,height,true)
  nodes.forEach((n,i) => {
    const offset = 16+88*i
    ;[n.id,n.parent,n.container,n.absolute ? 1 : 0].forEach((v,j)=>view.setUint32(offset+4*j,v,true))
    const fields = [
      n.width??-1, n.height??-1, n.flex??0, ...n.padding, n.gap??0, n.align, n.justify,
      n.left??0, n.top??0, n.intrinsicWidth, n.intrinsicHeight,
      n.minWidth??0, n.minHeight??0, n.maxWidth??-1, n.maxHeight??-1
    ]
    if(fields.length!==18 || !fields.every(Number.isFinite)) throw Error('Invalid layout values at '+n.id)
    fields.forEach((value,j)=>view.setFloat32(offset+16+4*j,value,true))
  })
  return bytes
}
