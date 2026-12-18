import type { Core, Presentation } from './contract.ts'
import type { Backdrop, MotionPlan } from './effects.ts'

export type AppMeta = {
  api?: number
  id: string
  title: string
  width: number
  height: number
  minWidth: number
  minHeight: number
  icon?: string
  storageKey?: string
  webStorageKey?: string
}
export type Paint = {
  backdrop?: Backdrop
  background?: string // #RRGGBB or #RRGGBBAA
  endColor?: string // vertical gradient
  color?: string
  borderColor?: string
  borderWidth?: number
  radius?: number
  opacity?: number
  fontSize?: number // logical px
  weight?: number // 400, 500, 600, 700
  textAlign?: 'left'|'center'|'right'|'justify'
  shadow?: string // solid shadow, offset in y
  shadowY?: number
}
export type DragEvent = {phase:'down'|'move'|'up'|'cancel'; x:number; y:number}
// All translations are relative to the last committed frame, never the last move.
export type DragPatch = {
  tokens:number[]
  dx:number
  dy:number
  paths:{token:number;d:string}[]
}
export type MotionPatch = {token:number; dx:number; dy:number; opacity?:number}
// Exactly one pending callback per renderer. All times are monotonic ms.
export interface MotionHost {
  now():number
  reduced():boolean
  request(tick:()=>void):void
  cancel():void
  patch(patches:MotionPatch[]):void
}
export interface DragCore {
  begin(input:Uint8Array):number
  move(x:number,y:number,output:Uint8Array):number
  end():void
}
export type ParagraphLine = {
  text:string; x:number; y:number; width:number
  runs?:{text:string;x:number}[] // Relative to x, only for justified lines.
}
export type Paragraph = {engine:'pretext'|'ptx1';lineHeight:number; truncated:boolean; lines:ParagraphLine[]}
export type Widget = Paint & {
  kind: 'box'|'text'|'button'|'input'|'image'|'scene'|'path'|'drag'
  d?: string
  strokeWidth?: number
  fill?: string
  cursor?: 'grab'|'crosshair'
  editText?: string // Draft source for a transient editor on an interactive layer.
  token: number
  x:number; y:number; width:number; height:number // absolute DIP/CSS px
  testId?: string  // AutomationId or data-testid
  label?: string // accessible name
  text?: string // button, static text or controlled input value
  paragraph?: Paragraph
  placeholder?: string
  maxLength?: number
  numeric?: boolean
  multiline?: boolean // Native editing, soft wrapping, LF in controlled values.
  disabled?: boolean
  selected?: boolean
  icon?: string // geometry path in 24x24, stroke with rounded caps
  iconSize?: number
  iconFill?: boolean
  src?: string // image, or leading image of button
  pixelated?: boolean
  showIds?: boolean // display artwork node IDs on scene
  grid?: boolean // dotted background on scene
  modal?: boolean // true on every node belonging to modal
  live?: boolean
}
export type HostFrame = {
  title:string
  scrollable?:boolean
  motion?: readonly MotionPlan[] // Only for delivery to a remote presenter.
  nodes: Widget[] // in paint order, sized by C++; boxes only draw their background/border
  progress?:number // 0..1, otherwise clear
  paused?:boolean
  modal?:boolean // restrict interaction to modal nodes
}
export type HostEvent =
  | ({kind:'drag';token:number} & DragEvent)
  | {kind:'resize';width:number;height:number}
  | {kind:'button';token:number}
  | {kind:'input';token:number;value:string}
  | {kind:'key';key:'Escape'|'Space'|'Enter'} // window shortcut, no duplicate button press
  | {kind:'wake'}
  | {kind:'retry';token?:number}
  | {kind:'press'; token:number; session:number;view:number;revision:number;source:1|2|3;
      x?:number;y?:number;downX?:number;downY?:number;id?:number} // scene coordinates
export interface Host {
  delegateMotion?: boolean
  motion?: MotionHost
  widgetBackdrops?: boolean
  sceneBackdrops?: boolean
  core: Core & {
    layout(input:Uint8Array,output:Uint8Array):number
    text?(input:Uint8Array,output:Uint8Array):number
    drag?: DragCore
  }
  viewport():{width:number;height:number}
  measure(node: Pick<Widget,'text'|'fontSize'|'weight'>):{width:number;height:number}
  measureRuns?(texts:readonly string[],fontSize:number,weight:number):number[]
  graphemes?(text:string):string[]
  textEpoch?():number
  fontFamily?():string
  textLocale?():string
  render(frame:HostFrame):void
  patchDrag?(patch:DragPatch):void
  // Lazy presenters can acquire resources before the atomic host swap.
  sceneTimeoutMs?:number
  sceneMutations?:boolean
  preparePresent?(token:number,data:Presentation,current?:()=>boolean):(() => void)|Promise<() => void>
  present(token:number,data:Presentation):void
  now():number
  load():string
  save(json:string):void
  ring():void
  scheduleBell(deadline:number|null):void // optional advance scheduling. null cancels
  report(message:string):void
  dispose():void
}
