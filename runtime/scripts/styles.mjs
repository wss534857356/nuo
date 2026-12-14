// Build-only CSS subset. The emitted application contains portable constants;
// neither host needs a stylesheet, selector engine or CSS parser.
import {readFile} from 'node:fs/promises'
import {parse, toPlainObject, lexer} from 'css-tree'

const lengths = {
  width:'width', height:'height', 'min-width':'minWidth', 'max-width':'maxWidth',
  'min-height':'minHeight', 'max-height':'maxHeight', gap:'gap', top:'top', left:'left',
  'border-radius':'radius', 'border-width':'borderWidth', 'font-size':'fontSize'
}
const colors = {background:'background', 'background-color':'background',color:'color','border-color':'borderColor'}
const curves = {
  linear:[0,0,1,1],ease:[.25,.1,.25,1], 'ease-in':[.42,0,1,1], 'ease-out':[0,0,.58,1],
  'ease-in-out':[.42,0,.58,1]
}

function requireValue(ok,detail) {
  if (!ok) throw Error(detail)
}
function one(values) {
  requireValue(values.length===1,'expected one value')
  return values[0]
}
function number(t) {
  requireValue(t?.type==='Number' && Number.isFinite(+t.value),'expected a finite number')
  return +t.value
}
function scalar(t) {
  return t?.type==='Percentage' ? +t.value/100 : number(t)
}
function length(t) {
  if (t?.type==='Number' && number(t)===0) return 0
  requireValue(t?.type==='Dimension' && t.unit==='px' && Number.isFinite(+t.value) && Math.abs(t.value)<=1e6,
    'expected a length in px or zero')
  return +t.value
}
function keyword(values,allowed) {
  const t=one(values)
  requireValue(t.type==='Identifier' && allowed.includes(t.name),'expected '+allowed.join(' or '))
  return t.name
}
function separator(t,op) { return t.type==='Operator' && t.value===op }
function rgb(t) {
  if (t.type==='Identifier' && t.name==='transparent') return '#00000000'
  if (t.type==='Hash' && /^([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(t.value)) {
    return '#'+(t.value.length<=4 ? [...t.value].map(c=>c+c).join('') : t.value).toUpperCase()
  }
  requireValue(t.type==='Function' && ['rgb','rgba'].includes(t.name), 'use a hex color, transparent or rgb()')
  const args=t.children.filter(v=>!(separator(v,',') || separator(v,'/')))
  requireValue(args.length===3 || args.length===4,'invalid rgb()')
  return '#'+args.map((v,i)=>{
    const channel=scalar(v)*(v.type==='Percentage'||i===3?255:1)
    requireValue(Number.isFinite(channel) && channel>=0 && channel<=255,'rgb() channel out of range')
    return Math.round(channel).toString(16).padStart(2,'0')
  }).join('').toUpperCase()
}
function filters(values) {
  if (values.length===1 && values[0].name==='none') return []
  const [blur,saturate]=values
  requireValue(values.length<=2 && blur?.type==='Function' && blur.name==='blur' &&
    (!saturate || (saturate.type==='Function' && saturate.name==='saturate')),
    'expected blur() followed by optional saturate()')
  const sigma=length(one(blur.children))
  requireValue(sigma>=0 && sigma<=128,'blur must be in [0,128] px')
  const out=[{kind:'blur',sigma}]
  if (saturate) {
    const amount=scalar(one(saturate.children))
    requireValue(amount>=0 && amount<=4,'saturate must be in [0,4]')
    out.push({kind:'saturate',amount})
  }
  return out
}
function transforms(values) {
  let translateX=0, translateY=0
  if (values.length===1 && values[0].name==='none') return {translateX,translateY}
  for (const v of values) {
    requireValue(v.type==='Function','expected a translation')
    if (v.name==='translateX') translateX+=length(one(v.children))
    else if (v.name==='translateY') translateY+=length(one(v.children))
    else if (v.name==='translate') {
      const args=v.children.filter(c=>!separator(c,','))
      translateX+=length(args[0])
      if (args.length===2) translateY+=length(args[1])
    } else throw Error('only translations are supported')
  }
  return {translateX,translateY}
}
function transitions(values) {
  const out={}
  if (values.length===1 && values[0].name==='none') return out
  let i=0
  while (i<values.length) {
    const key=keyword([values[i++]],['opacity','transform'])
    const time=values[i++]
    requireValue(time?.type==='Dimension' && ['s','ms'].includes(time.unit),'expected ms or s')
    const duration=+time.value*(time.unit==='s'?1000:1)
    requireValue(duration>=0 && duration<=60000,'duration out of range')
    let easing=curves.ease
    if (values[i] && !separator(values[i],',')) {
      const curve=values[i++]
      if (curve.type==='Function' && curve.name==='cubic-bezier') {
        easing=curve.children.filter(c=>!separator(c,',')).map(number)
        requireValue(easing.length===4 && [easing[0],easing[2]].every(x=>x>=0 && x<=1),'invalid cubic-bezier')
      } else easing=curves[keyword([curve],Object.keys(curves))]
    }
    if (i<values.length) requireValue(separator(values[i++],','),'unexpected transition value')
    out[key]={kind:'timing',duration,easing}
  }
  return out
}

function declaration({property:key,value,important}) {
  requireValue(!important && value?.type==='Value','expected a static declaration without !important')
  const v=value.children
  if (key==='-nuo-material') return {material:keyword(v,['frosted','frosted-dark','none'])}
  if (key==='-nuo-fallback') {
    const fallback=rgb(one(v))
    requireValue(fallback.length===7,'expected an opaque fallback color')
    return {fallback}
  }
  const check=lexer.matchProperty(key,value)
  requireValue(!!check.matched,'unsupported property or invalid CSS value')
  if (Object.hasOwn(lengths,key)) {
    const px=length(one(v))
    requireValue(px>=0 || key==='top' || key==='left','expected a non-negative length')
    return {[lengths[key]]:px}
  }
  if (Object.hasOwn(colors,key)) return {[colors[key]]:rgb(one(v))}
  switch(key) {
    case 'padding': {
      const p=v.map(length)
      requireValue(p.length>=1 && p.length<=4 && p.every(x=>x>=0),'invalid padding')
      return {padding:p.length===1?p[0]:p.length===3?[...p,p[1]]:p}
    }
    case 'border': {
      if(v.length===1 && v[0].name==='none')return {borderWidth:0,borderColor:'#00000000'}
      requireValue(v.length===3 && v[1].name==='solid','expected width solid color')
      return {borderWidth:length(v[0]),borderColor:rgb(v[2])}
    }
    case 'position': return {absolute:keyword(v,['absolute','static'])==='absolute'}
    case 'align-items': return {align:keyword(v,['flex-start','start','flex-end','end','center','stretch']).replace('flex-','')}
    case 'justify-content': return {justify:keyword(v,['flex-start','start','flex-end','end','center','space-between']).replace('flex-','')}
    case 'text-align': return {textAlign:keyword(v,['left','center','right'])}
    case 'font-weight': {
      const t=one(v),weight=t.name==='bold'?700:t.name==='normal'?400:number(t)
      requireValue(weight>=1 && weight<=999 && Number.isInteger(weight),'invalid font weight')
      return {weight}
    }
    case 'opacity': {
      const opacity=scalar(one(v))
      requireValue(opacity>=0 && opacity<=1,'opacity must be in [0,1]')
      return {opacity}
    }
    case 'flex-grow': return {flex:number(one(v))}
    case 'backdrop-filter': return {backdrop:filters(v)}
    case 'transform': return transforms(v)
    case 'transition': return {transition:transitions(v)}
    default: throw Error('unsupported property')
  }
}

export function compileStyles(source,file='style.nuo.css') {
  function fail(pos,msg) { throw Error(file+':'+pos.line+':'+pos.column+' '+msg) }
  let sheet
  try { sheet=toPlainObject(parse(source,{positions:true,onParseError(e){throw e}})) }
  catch(e) { fail(e,e.message) }
  const out=Object.create(null)
  for (const rule of sheet.children) {
    if(rule.type!=='Rule' || rule.prelude?.type!=='SelectorList')
      fail(rule.loc.start,'only class rules are supported')
    const style={}
    for(const d of rule.block.children) {
      if(d.type!=='Declaration') fail(d.loc.start,'expected a declaration')
      try { Object.assign(style,declaration(d)) }
      catch(e) { fail(d.loc.start,d.property+' — '+e.message) }
    }
    for(const selector of rule.prelude.children) {
      const [item]=selector.children
      if(selector.children.length!==1 || item.type!=='ClassSelector' ||
         !/^[a-zA-Z_][\w-]*$/.test(item.name) || Object.hasOwn(Object.prototype,item.name))
        fail(selector.loc.start,'expected a single .class name')
      const resolved=Object.assign(out[item.name]??={},style)
      if(resolved.material!==undefined && resolved.backdrop!==undefined)
        fail(rule.loc.start,'material and backdrop-filter cannot be combined')
    }
  }
  return out
}

export const stylesPlugin={
  name:'nuo-styles',
  setup(builder) {
    builder.onLoad({filter:/\.nuo\.css$/},async({path})=>({
      contents:JSON.stringify(compileStyles(await readFile(path,'utf8'),path)), loader:'json'
    }))
  }
}
