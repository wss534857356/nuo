import { createElement, type ReactNode } from 'react'
import { styled, type NuoStyle, type StyleProp, type SurfaceStyle } from './styles.ts'
export { blur, saturate, defineStyle, timing, cubicBezier, spring } from './styles.ts'
export type { NuoStyle, StyleProp, Motion, Animation, Curve, Spring, Tween, Filter, SurfaceStyle } from './styles.ts'
import type { Box, RectSpec } from '@nuo/protocol'
import type { DragEvent } from '@nuo/protocol/host'
export type { DragEvent } from '@nuo/protocol/host'
export type { DragPreview, DragConnection } from '@nuo/protocol'
import type { DragPreview, DragConnection } from '@nuo/protocol'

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
export type Attributes = NuoStyle & {style?:StyleProp; testId?:string; label?:string; live?:boolean; modal?:boolean}
type Container = Attributes & {children?:ReactNode; grid?:boolean}
export type Shortcut = 'Escape'|'Space'|'Enter'
export type WindowProps = Container & {
  title:string; progress?:number; paused?:boolean; scrollable?:boolean; onKey?:(key:Shortcut)=>void
}
type Control = Attributes & {disabled?:boolean}
type Caption = string | number | readonly (string|number)[]
export type ButtonProps = Control & {children?:Caption; onPress():void; selected?:boolean
  icon?:string; iconSize?:number; iconFill?:boolean; src?:string; pixelated?:boolean}
export type FieldProps = Control & {value:string; onChangeText:(s:string)=>void; placeholder?:string
  numeric?:boolean; maxLength?:number; multiline?:boolean}
export type TextAreaProps = Omit<FieldProps,'numeric'|'multiline'>
export interface SceneProps extends Container { viewBox:Box; showIds?:boolean; grid?:boolean; pixelated?:boolean }

const caption = (v: Caption | undefined) => Array.isArray(v) ? v.join('') : String(v ?? '')
export const Window = (props: WindowProps) => createElement('window',{align:'stretch',...styled(props)})
export const Row = (props: Container) => createElement('row',styled(props))
export const Column = (props: Container) => createElement('column',styled(props))
export const Stack = (props: Container & {dragLayer?:string}) => createElement('stack',styled(props))
export const Spacer = (props: Layout & {style?:StyleProp}) => createElement('stack', {flex:1,...styled(props)})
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
  createElement('text', {...styled(rest),text:caption(children)})
export const Button = ({children,...rest}: ButtonProps) =>
  createElement('button', {...styled(rest),text:caption(children)})
export const TextInput = ({value,...rest}: FieldProps) =>
  createElement('input', {...styled(rest),text:rest.multiline ? value.replace(/\r\n?/g,'\n') : value})
export const TextField = TextInput
export const TextArea = (props: TextAreaProps) => createElement(TextInput,{...props,multiline:true})
export const Image = (props: Attributes & {src:string; pixelated?:boolean}) => createElement('image',styled(props))
export const Path = (props: Attributes & {d:string; strokeWidth?:number; fill?:string; connection?:DragConnection}) =>
  createElement('path', styled(props))
// During a retained preview the host consumes move events. Always commit from
// the up coordinates. Hosts without this capability still send every move.
export const DragArea = (props: Control & {cursor?:'grab'|'crosshair'; preview?:DragPreview; onDrag:(event:DragEvent)=>void
    editText?:string; onChangeText?:(value:string)=>void}) =>
  createElement('drag', styled(props))
export const SceneView = (props:SceneProps) => createElement('scene', styled(props))
export const Rect = (props:RectSpec) => createElement('rect',props)

// A paint operation inside SceneView, deliberately outside its hit map.
export type BackdropProps = SurfaceStyle & {
  x:number; y:number; width:number; height:number
  radius?:number; background?:string; style?:StyleProp
}
export const BackdropFilter = (props:BackdropProps) => createElement('backdrop',styled(props))
