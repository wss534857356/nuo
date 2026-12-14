import { createElement, type ReactNode } from 'react'
import type { Box, RectSpec } from '@paper/protocol'
import type { DragEvent } from '@paper/protocol/host'
export type { DragEvent } from '@paper/protocol/host'
export type { DragPreview, DragConnection } from '@paper/protocol'
import type { DragPreview, DragConnection } from '@paper/protocol'

export interface Layout {
  width?: number; height?: number; flex?: number; gap?: number
  padding?: number | readonly [number,number] | readonly [number,number,number,number]
  align?: 'start'|'center'|'end'|'stretch'
  justify?: 'start'|'center'|'end'|'space-between'
  absolute?: boolean; left?: number; top?: number
  minWidth?:number; minHeight?:number; maxWidth?:number; maxHeight?:number
}
export interface Style {
  background?:string; endColor?:string; color?:string; opacity?:number
  radius?:number; borderColor?:string; borderWidth?:number
  shadow?:string; shadowY?:number
  fontSize?:number; weight?:number; textAlign?:'left'|'center'|'right'
}
export type Attributes = Style & Layout & {testId?:string; label?:string; live?:boolean; modal?:boolean}
type Container = Attributes & {children?:ReactNode; grid?:boolean}
export type Shortcut = 'Escape'|'Space'|'Enter'
export type WindowProps = Container & {
  title:string; progress?:number; paused?:boolean; onKey?:(key:Shortcut)=>void
}
type Control = Attributes & {disabled?:boolean}
type Caption = string | number | readonly (string|number)[]
export type ButtonProps = Control & {children?:Caption; onPress():void; selected?:boolean
  icon?:string; iconSize?:number; iconFill?:boolean; src?:string; pixelated?:boolean}
export type FieldProps = Control & {value:string; onChangeText:(s:string)=>void; placeholder?:string
  numeric?:boolean; maxLength?:number}
export interface SceneProps extends Container { viewBox:Box; showIds?:boolean; grid?:boolean; pixelated?:boolean }

const caption = (v: Caption | undefined) => Array.isArray(v) ? v.join('') : String(v ?? '')
export const Window = (props: WindowProps) => createElement('window',{align:'stretch',...props})
export const Row = (props: Container) => createElement('row',props)
export const Column = (props: Container) => createElement('column',props)
export const Stack = (props: Container & {dragLayer?:string}) => createElement('stack',props)
export const Spacer = (props: Layout) => createElement('stack', {flex:1,...props})
export type TextProps = Omit<Attributes,'textAlign'> & {
  children:Caption
  textEngine?:'pretext'|'ptx1'
  textAlign?:'left'|'center'|'right'|'justify'
  wrap?:boolean
  lineHeight?:number
  maxLines?:number
  overflow?:'clip'|'ellipsis'
}
export const Text = ({children,...rest}: TextProps) =>
  createElement('text', {...rest,text:caption(children)})
export const Button = ({children,...rest}: ButtonProps) =>
  createElement('button', {...rest,text:caption(children)})
export const TextInput = ({value,...rest}: FieldProps) =>
  createElement('input', {...rest,text:value})
export const TextField = TextInput
export const Image = (props: Attributes & {src:string; pixelated?:boolean}) => createElement('image',props)
export const Path = (props: Attributes & {d:string; strokeWidth?:number; fill?:string; connection?:DragConnection}) =>
  createElement('path', props)
// During a retained preview the host consumes move events. Always commit from
// the up coordinates. Hosts without this capability still send every move.
export const DragArea = (props: Control & {cursor?:'grab'|'crosshair'; preview?:DragPreview; onDrag:(event:DragEvent)=>void}) =>
  createElement('drag', props)
export const SceneView = (props:SceneProps) => createElement('scene', props)
export const Rect = (props:RectSpec) => createElement('rect',props)
