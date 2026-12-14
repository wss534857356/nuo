import { validBackdrop, type Backdrop, type SceneBackdrop } from '@nuo/protocol'
import type { NuoStyle } from '@nuo/components'

export function resolveBackdrop(p:NuoStyle, implicit=false):Backdrop | undefined {
  const {material, backdrop} = p
  if (material === undefined && backdrop === undefined && !implicit) return
  if (material !== undefined && !['frosted','frosted-dark','none'].includes(material))
    throw Error('Unknown material '+material)
  if (material !== undefined && backdrop !== undefined)
    throw Error('Choose material or backdrop, not both')
  if (material === 'none' && !implicit) return
  if (p.endColor !== undefined) throw Error('Backdrop requires a single tint')
  const dark = material === 'frosted-dark'
  let sigma = 12, saturation = 1.2
  if (backdrop !== undefined) {
    if (!Array.isArray(backdrop) || backdrop.length > 2 ||
        backdrop.length > 0 && backdrop[0]?.kind !== 'blur' ||
        backdrop.length > 1 && backdrop[1]?.kind !== 'saturate')
      throw Error('Expected blur followed by optional saturate')
    if (!backdrop.length && !implicit) return
    sigma = backdrop.length ? backdrop[0].sigma : 0
    saturation = backdrop.length > 1 ? backdrop[1].amount : 1
  }
  const defaultColor = backdrop !== undefined || material === 'none' ? '#00000000'
    : dark ? '#0A22249E' : '#FFFFFF9E'
  const tint = p.background === 'transparent' ? '#00000000' : p.background ?? defaultColor
  const effect = {
    sigma: material === 'none' ? 0 : sigma, saturation: material === 'none' ? 1 : saturation,
    tint, fallback:p.fallback ?? (dark ? '#173639' : '#F4F8F6'),
  }
  if (!validBackdrop(effect)) throw Error('Invalid backdrop values, tint or opaque fallback')
  return effect
}

export function sceneBackdrop(props:Record<string,unknown>, at:number):SceneBackdrop {
  for (const key of Object.keys(props)) {
    if (!['x','y','width','height','radius','material','backdrop','fallback','background'].includes(key)
        && props[key]!=null)
      throw Error('Unsupported BackdropFilter property '+key)
  }
  const {x,y,width,height,radius=0} = props as unknown as SceneBackdrop
  return {at,x,y,width,height,radius,...resolveBackdrop(props as NuoStyle, true)!}
}
