import {createBoardText} from '../cpui/board-text.js'
import {CW,CH,labels} from './model.js'

const colors=[
  ['#FFF3CF','#E8C475','#9B6016','#FFE09B'],
  ['#F1EAFE','#C5ADEE','#7753B2','#E4D5FF'],
  ['#E4F1FF','#9ABFE6','#356EA7','#C9E3FF'],
  ['#E4F6E6','#99CCAC','#247455','#BCE7CF'],
  ['#FFEAE1','#EDB29B','#B35439','#FFD1BC'],
  ['#F9EBF3','#DDA7C1','#984369','#F7D0E1'],
  ['#164E45','#103D36','#D0F8E0','#307165'],
]
const icons=[
  'M9 18V16 C9 14 5 13 5 9 C5 0 19 0 19 9 C19 13 15 14 15 16 V18 Z M10 21H14 M12 17V11 M9 9L12 12L15 9',
  'M12 7C12 12 4 12 4 7C4 2 12 2 12 7 M2 20V18C2 12 14 12 14 18V20 M16 4C20 5 20 11 16 11 M17 14C21 15 22 17 22 20',
  'M5 15L16 4L20 8L9 19L4 20Z M14 6L18 10',
  'M4 4H20Q22 4 22 6V18Q22 20 20 20H4Q2 20 2 18V6Q2 4 4 4Z M2 9H22 M9 9V20',
  'M6 3H18Q21 3 21 6V15Q21 18 18 18H11L6 22V18Q3 18 3 15V6Q3 3 6 3Z M8 10L11 13L16 8',
  'M4 6H20 M4 12H18 M4 18H14',
  'M12 2L22 7L12 12L2 7Z M2 12L12 17L22 12 M2 17L12 22L22 17'
]

// One shared sprite per card style. Only vector decorations are baked here.
// All title pixels below come from Rust, even on the PixiJS path.
function decorate([paper,edge,ink,tile],icon){
  const c=new OffscreenCanvas(CW,CH).getContext('2d',{willReadFrequently:true})
  c.lineJoin=c.lineCap='round'
  function box(x,y,w,h,r,color,border){
    c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=color;c.fill()
    if(border){c.strokeStyle=border;c.lineWidth=1.6;c.stroke()}
  }
  box(7,5,CW-14,84,18,'#153E321A')
  box(7,1,CW-14,84,18,paper,edge)
  box(25,23,40,40,12,tile)
  c.save()
  c.translate(33,31);c.lineWidth=1.9;c.strokeStyle=ink
  c.stroke(new Path2D(icon));c.restore()
  for(const x of [7,CW-7]){
    box(x-6,39,12,12,6,'#FFFFFF','#52756D')
    box(x-2,43,4,4,2,'#52756D')
  }
  return c.getImageData(0,0,CW,CH)
}

export function makeSkins(glyphs,font){
  const text=createBoardText(glyphs_bindings,glyphs,font)
  const images=[null]
  function add({width,height,data}){
    images.push({width,height,data})
    return images.length-1
  }
  const skins=colors.map((style,i)=>add(decorate(style,icons[i])))
  const pieces=new Map()
  const split=new Intl.Segmenter('zh',{granularity:'grapheme'})
  function word(value,white=false){
    const key=Number(white)+value
    if(!pieces.has(key)){
      const w={fontSize:19,text:value,color:white?'#FFFFFF':'#193C37'}
      const width=text.measure(w).width
      const pixels=text.pixels({...w,width})
      pieces.set(key,{id:add(pixels),width})
    }
    return pieces.get(key)
  }
  const numbers=Array.from({length:100},(_,i)=>word(String(i).padStart(2,'0')))
  const heads=labels.map(v=>word(v+' '))
  const store=new WeakMap()
  function parts(c){
    if(store.has(c))return store.get(c)
    const list=[{asset:skins[c.kind],x:-CW/2,y:-CH/2}]
    let words=[]
    const number=String(c.id).padStart(4,'0')
    // 10k distinct titles use reusable pieces, not 10k label textures.
    if(c.kind<6&&c.title===labels[c.kind]+' '+number){
      words=[heads[c.kind],numbers[Math.floor(c.id/100)],numbers[c.id%100]]
    }else{
      const white=c.kind===6
      let used=0
      const dots=word('…',white)
      for(const {segment} of split.segment(c.title)){
        const piece=word(segment,white)
        if(used+piece.width>116){
          while(used+dots.width>116&&words.length)used-=words.pop().width
          words.push(dots)
          break
        }
        words.push(piece);used+=piece.width
      }
    }
    let left=Math.round(27-words.reduce((n,w)=>n+w.width,0)/2)
    for(const part of words){
      list.push({asset:part.id,x:left-2,y:-2-images[part.id].height/2})
      left+=part.width
    }
    store.set(c,list)
    return list
  }
  return {images,parts,stats:()=>({...text.stats(),assets:images.length-1})}
}
