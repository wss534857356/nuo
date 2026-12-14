import type { SceneBackdrop } from './effects.ts'

// Internal host bindings shared by the scene reconciler, transports and presenters.
export interface Core {
  version(): number
  capabilities(): number
  create(session: number, view: number): number
  destroy(slot: number): void
  stage(slot: number, bytes: Uint8Array, semanticsOK: boolean): number
  activate(slot: number, revision: number): number
  abort(slot: number, revision: number): number
  hit(slot: number, revision: number, x: number, y: number): number
}

export type Box = readonly [number, number, number, number]
export interface RectSpec {
  id: number
  x: number
  y: number
  width: number
  height: number
  fill: string // #rrggbb or #rrggbbaa
  label?: string
  onPress?: () => void
}
export interface Scene {
  viewBox: Box
  rects: readonly RectSpec[]
  backdrops?: readonly SceneBackdrop[]
}
export interface Stamp { session: number; view: number; revision: number }
export interface Presentation extends Stamp {
  bytes: Uint8Array
  backdrops?: readonly SceneBackdrop[]
  semantics: readonly {id: number; label: string; action: 'press'}[]
}
export interface Options {
  core: Core
  sceneMutations?: boolean // opt in only if the presenter accepts RSC2 kind 6
  view: number
  nextSession: () => number
  prepare: (data: Presentation, current:()=>boolean) => Promise<() => void> | (() => void)
  error: (error: Error) => void
  timeoutMs?: number
}
export interface Controller {
  submit(scene: Scene, onActivated?: () => void): void
  // In scene coordinates. Record this version on pointer down.
  active(): Stamp | null
  hit(x: number, y: number): number
  press(stamp: Stamp, id: number, source: 1 | 2 | 3): boolean
  recover(): void
  dispose(): void
}
