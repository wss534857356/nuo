// Only resolved, serializable data crosses the presentation boundary. Scene
// coordinates are viewBox units. Ordinary widgets use logical CSS px / DIP.
export type Backdrop = Readonly<{
  sigma: number
  saturation: number
  tint: string
  fallback: string
}>
export type SceneBackdrop = Backdrop & Readonly<{
  at: number // Number of RSC2 rectangles already painted.
  x: number
  y: number
  width: number
  height: number
  radius: number
}>
export const MAX_BACKDROPS = 64

export function sameBackdrops(a:readonly SceneBackdrop[] = [], b:readonly SceneBackdrop[] = []) {
  return a.length === b.length && a.every((v,i)=>{
    const w=b[i]
    return v.at===w.at && v.x===w.x && v.y===w.y && v.width===w.width && v.height===w.height &&
      v.radius===w.radius && v.sigma===w.sigma && v.saturation===w.saturation &&
      v.tint===w.tint && v.fallback===w.fallback
  })
}

export type Curve = readonly [number, number, number, number]
export type Tween = {kind:'timing'; duration:number; easing:Curve}
export type Spring = {kind:'spring'; stiffness:number; dampingRatio:number; mass:number}
export type Animation = Tween | Spring
export type MotionPlan = {
  token:number; members:number[]
  x:number; y:number; opacity:number
  xSpec?:Animation; ySpec?:Animation; fade?:Animation
}

export function validBackdrop(b: Backdrop) {
  return Number.isFinite(b.sigma) && b.sigma >= 0 && b.sigma <= 128 &&
    Number.isFinite(b.saturation) && b.saturation >= 0 && b.saturation <= 4 &&
    typeof b.tint === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(b.tint) &&
    typeof b.fallback === 'string' && /^#[\da-f]{6}$/i.test(b.fallback)
}

// Called at commit and again when accepting a scene from another realm.
// Whitelist the fields so callbacks or uncommitted values cannot leak through.
export function copyBackdrops(input: readonly SceneBackdrop[] | undefined, count: number) {
  if (input === undefined) return undefined
  if (!Array.isArray(input) || input.length > MAX_BACKDROPS) throw Error('Invalid backdrop count')
  let prior = 0
  return input.map((b: SceneBackdrop) => {
    if (!b || !validBackdrop(b) || !Number.isInteger(b.at) || b.at < prior || b.at > count ||
        ![b.x,b.y,b.width,b.height,b.radius].every(v => Number.isFinite(v) && Math.abs(v) <= 1e6) ||
        b.width <= 0 || b.height <= 0 || b.radius < 0) throw Error('Invalid scene backdrop')
    prior = b.at
    const {at,x,y,width,height,radius,sigma,saturation,tint,fallback} = b
    return {at,x,y,width,height,radius,sigma,saturation,tint,fallback}
  })
}
