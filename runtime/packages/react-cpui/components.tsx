import { Children, createElement, type ReactNode } from 'react'

// CPUI owns layout, text shaping and input. Pass values and handlers to the
// reconciler as separate props; React text instances are never sent to Rust.
export type Size = number | 'fill'
export type ControlSize = 'small' | 'medium' | 'large'
export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
export type Caption = string | number | readonly (string | number)[]
export type Option<T extends string | number> = Extract<T, string> | {
  label: string
  value: T
  disabled?: boolean
}

interface Control {
  ariaLabel?: string
  tooltip?: string
  disabled?: boolean
}
interface Change<T> extends Control {
  value: T
  onChange?: (value: T) => void
}
export interface LayoutProps {
  width?: Size
  height?: Size
  minWidth?: number
  minHeight?: number
  maxWidth?: number
  maxHeight?: number
  padding?: number
  paddingX?: number
  paddingY?: number
  gap?: number
  gapX?: number
  gapY?: number
  align?: 'start' | 'center' | 'end' | 'stretch' | 'baseline'
  justify?: 'start' | 'center' | 'end' | 'between' | 'around' | 'evenly'
  wrap?: boolean
  radius?: number
  background?: string
  color?: string
  borderColor?: string
  borderWidth?: number
  disabled?: boolean
}
export interface ContainerProps extends LayoutProps { children?: ReactNode }
export interface GridProps extends ContainerProps { columns?: number; minColumnWidth?: number }
export interface TextProps extends Control {
  children?: Caption
  text?: string
  width?: Size
  color?: string
  fontSize?: number
  weight?: number
  lineHeight?: number
  textAlign?: 'left' | 'center' | 'right'
  maxLines?: number
  muted?: boolean
  mono?: boolean
  italic?: boolean
  selectable?: boolean
}
export interface ButtonProps extends Control {
  children?: Caption
  text?: string
  variant?: 'default' | 'primary' | 'outline' | 'ghost' | 'danger' | 'link'
  width?: Size
  size?: ControlSize
  loading?: boolean
  onClick?: () => void
}
export interface BooleanProps extends Change<boolean> { children?: Caption; label?: string }
export interface InputProps extends Change<string> {
  placeholder?: string
  size?: ControlSize
  width?: Size
  height?: Size
  readOnly?: boolean
  password?: boolean
  clearable?: boolean
  autofocus?: boolean
  revealable?: boolean
  mono?: boolean
  noWrap?: boolean
  rows?: number
  maxRows?: number
  maxLength?: number
  onSubmit?: (value: string) => void
}
export interface NumericProps { min?: number; max?: number; step?: number; width?: Size }
export interface ChoiceProps<T extends string | number> extends Change<T> {
  options: readonly Option<T>[]
}
export interface FeedbackProps extends Control { children?: Caption; text?: string; tone?: Tone; onClose?: () => void }
export interface AvatarProps extends Control {
  name?: string
  text?: string
  children?: Caption
  size?: number
  color?: string
  background?: string
}

const caption = (v?: Caption) => Array.isArray(v) ? v.join('') : String(v ?? '')
function named<T extends { children?: Caption; text?: string }>(kind: string, { children, text, ...rest }: T) {
  return createElement(kind, { ...rest, text: text ?? caption(children) })
}
function container<T extends { children?: ReactNode }>(kind: string, { children, ...props }: T) {
  return createElement(kind, props, Children.map(children, child =>
    typeof child === 'string' || typeof child === 'number' || typeof child === 'bigint'
      ? createElement('Text', { text: String(child) }) : child))
}

export const Column = (props: ContainerProps) => container('Column', props)
export const Row = (props: ContainerProps) => container('Row', props)
export const Flow = (props: ContainerProps) => container('Flow', props)
export const Stack = (props: ContainerProps) => container('Stack', props)
export const Scroll = (props: ContainerProps) => container('Scroll', props)
export const Card = (props: ContainerProps) => container('Card', props)
export const Grid = (props: GridProps) => container('Grid', props)
export const Skeleton = (props: ContainerProps) => container('Skeleton', props)
export const Separator = () => createElement('Separator')
export const Spacer = (props: { size?: number }) => createElement('Spacer', props)
export const LineBreak = () => createElement('LineBreak')
export const Text = (props: TextProps) => named('Text', props)
export const Heading = (props: TextProps) => named('Heading', props)
export const Title = (props: TextProps) => named('Title', props)
export const Kbd = (props: Control & { children?: Caption; text?: string }) => named('Kbd', props)

export const Button = (props: ButtonProps) => named('Button', props)
export const Checkbox = ({ children, label, ...rest }: BooleanProps & { indeterminate?: boolean }) =>
  createElement('Checkbox', { ...rest, label: label ?? caption(children) })
export const Switch = ({ children, label, ...rest }: BooleanProps) =>
  createElement('Switch', { ...rest, label: label ?? caption(children) })
export const Toggle = (props: Change<boolean> & { children?: Caption; text?: string; outline?: boolean; size?: ControlSize }) =>
  named('Toggle', props)
export const TextInput = (props: Omit<InputProps, 'rows'>) => createElement('TextInput', props)
export const Textarea = (props: Omit<InputProps, 'password' | 'revealable'>) => createElement('Textarea', props)
export const NumberInput = (props: NumericProps & Change<number> & { decimals?: number; size?: ControlSize }) =>
  createElement('NumberInput', props)
export const Slider = (props: NumericProps & Change<number>) => createElement('Slider', props)
export const RangeSlider = (props: NumericProps & Change<[number, number]>) => createElement('RangeSlider', props)
export function RadioGroup<T extends string | number>(props: Omit<ChoiceProps<T>, 'tooltip'> & { horizontal?: boolean }) {
  return createElement('RadioGroup', props)
}
export function Select<T extends string | number>(props: ChoiceProps<T> & { width?: Size; size?: ControlSize }) {
  return createElement('Select', props)
}
export function Segmented<T extends string | number>(props: Omit<ChoiceProps<T>, 'tooltip'> & { width?: 'fill'; size?: ControlSize }) {
  return createElement('Segmented', props)
}
export function Tabs<T extends string | number>(props: ChoiceProps<T> & { line?: boolean }) {
  return createElement('Tabs', props)
}

export const Badge = (props: FeedbackProps) => named('Badge', props)
export const Alert = (props: FeedbackProps & { title?: string }) => named('Alert', props)
export const Progress = (props: Control & { value?: number | null; width?: Size }) => createElement('Progress', props)
export const Spinner = (props: Control & { size?: number }) => createElement('Spinner', props)
export const Avatar = ({ children, ...props }: AvatarProps) =>
  createElement('Avatar', children == null ? props : { ...props, text: caption(children) })
export const AvatarGroup = (props: { children?: ReactNode; max?: number }) => container('AvatarGroup', props)
export const Empty = (props: { title?: string; description?: string; children?: ReactNode }) => container('Empty', props)
export const Collapsible = (props: Pick<Change<boolean>, 'value' | 'onChange'> & { title: string; children?: ReactNode }) =>
  container('Collapsible', props)
export const Pagination = (props: Change<number> & { pages: number; siblings?: number; simple?: boolean }) =>
  createElement('Pagination', props)
