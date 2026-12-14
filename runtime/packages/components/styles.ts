import type {Layout, Style} from './index.tsx'
import type {Animation, Curve, Spring, Tween} from '@nuo/protocol'
export type {Animation, Curve, Spring, Tween} from '@nuo/protocol'

export type Filter = {kind:'blur'; sigma:number} | {kind:'saturate'; amount:number}
export type Motion = Partial<Record<'translateX' | 'translateY' | 'opacity', Animation>>
export interface SurfaceStyle {
  material?: 'frosted' | 'frosted-dark' | 'none'
  backdrop?: readonly Filter[]
  fallback?: string
}
export type NuoStyle = Layout & Style & SurfaceStyle & {
  translateX?: number
  translateY?: number
  motion?: Motion
  transition?: {transform?: Animation; opacity?: Animation}
}
type OptionalStyle = NuoStyle | false | undefined | null
export type StyleProp = OptionalStyle | readonly OptionalStyle[]

export const blur = ({sigma}:{sigma:number}):Filter => ({kind:'blur',sigma})
export const saturate = (amount:number):Filter => ({kind:'saturate',amount})
export const cubicBezier = (x1:number,y1:number,x2:number,y2:number):Curve => [x1,y1,x2,y2]
export const timing = (duration:number, easing:Curve=[.25,.1,.25,1]):Tween => ({kind:'timing',duration,easing})
export const spring = ({stiffness=320,dampingRatio=.78,mass=1}:Partial<Omit<Spring,'kind'>>={}):Spring =>
  ({kind:'spring',stiffness,dampingRatio,mass})

const keys = new Set([
  'width','height','flex','gap','padding','align','justify','absolute','left','top',
  'minWidth','minHeight','maxWidth','maxHeight','background','endColor','color',
  'opacity','radius','borderColor','borderWidth','shadow','shadowY','fontSize','weight',
  'textAlign','material','backdrop','fallback','translateX','translateY','motion','transition'
])

function assignStyle(target:Record<string,unknown>, source:OptionalStyle) {
  if (source == null || source === false) return
  if (typeof source !== 'object' || Array.isArray(source)) throw Error('Expected a Nuo style object')
  for (const [key,value] of Object.entries(source)) {
    if (!keys.has(key)) throw Error('Unsupported Nuo style property '+key)
    if (value !== undefined) target[key] = value
  }
}
export function defineStyle<const T extends NuoStyle>(style:T): Readonly<T> {
  const copy = {}
  assignStyle(copy,style)
  return Object.freeze(copy) as Readonly<T>
}

// Normalize before creation of host elements, so layout, drag origin and
// text measurement see exactly the same props. Styles cannot add events.
export function styled<T extends {style?:StyleProp}>(props:T) {
  if (props.style == null) return props
  const {style,...explicit} = props
  const out:Record<string,unknown> = {}
  if (Array.isArray(style)) for (const item of style) assignStyle(out,item)
  else assignStyle(out,style as OptionalStyle)
  return {...out,...explicit}
}
