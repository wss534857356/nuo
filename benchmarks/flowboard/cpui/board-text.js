// The same Rust font reader runs inside Web and Node. The editable board
// never needs a browser or Windows font call to display or measure a label.
export function createBoardText(bindings,module,font){
  bindings.initSync({module})
  const face=new bindings.Glyphs(font)
  let rendered=0
  const advances=new Map()
  return {
    measure({text='',fontSize=16}){
      const key=fontSize+'|'+text
      let width=advances.get(key)
      if(width===undefined){
        width=Math.ceil(face.measure(text,fontSize))
        if(advances.size>=512)advances.clear()
        advances.set(key,width)
      }
      return {width,height:Math.ceil(fontSize*1.3)}
    },
    pixels(w){
      const color=w.color||'#163c35'
      const rgba=parseInt(color.slice(1)+(color.length===7?'ff':''),16)
      const inset=w.icon?(w.iconSize||18)+6:0
      const limit=Math.max(0,Math.floor(w.width-inset))
      const data=face.render(w.text,w.fontSize||16,limit,rgba)
      rendered++
      return {width:face.width(),height:face.height(),data}
    },
    stats(){return {glyphs:face.cached(),labels:rendered}},
    dispose(){face.free()}
  }
}

export function labelKey(w){
  return w.text?[w.fontSize,w.width,w.iconSize,w.color,w.text].join('|'):'logo'
}

// One atlas generation contains current UI assets and at most a bounded
// number of obsolete titles. Repack only on a complete scene, never a move.
export function sceneAssets(text,logo,upload,clear){
  const ids=new Map()
  let generations=1
  function map(nodes){
    if(ids.size>240){
      clear()
      ids.clear()
      generations++
    }
    return nodes.map(w=>{
      if(!w.text&&w.kind!=='image')return w
      const key=labelKey(w)
      if(!ids.has(key)){
        const pixels=w.text?text.pixels(w):logo
        const id=ids.size+1
        upload(id,pixels)
        ids.set(key,id)
      }
      return {...w,asset:ids.get(key)}
    })
  }
  return {map,stats:()=>({assets:ids.size,generations})}
}
