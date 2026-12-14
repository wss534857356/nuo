import * as React from 'react'
import * as jsx from 'react/jsx-runtime'
import { createRoot } from 'react-dom/client'
import { View, Text as NativeText, Image as NativeImage, Pressable, StyleSheet, useWindowDimensions } from 'react-native-web'

// The same compiled application provides the tree, paths and state reducer
// to both hosts. This adapter leaves geometry to RN Web's layout primitives.
type Props = {
  children?: React.ReactNode
  testId?: string; label?: string; live?: boolean
  width?: number; height?: number; flex?: number; absolute?: boolean; left?: number; top?: number
  gap?: number; padding?: number | readonly number[]
  align?: 'start' | 'center' | 'end' | 'stretch'
  justify?: 'start' | 'center' | 'end' | 'space-between'
  color?: string; background?: string; borderColor?: string; borderWidth?: number
  radius?: number; shadow?: string; shadowY?: number; opacity?: number; grid?: boolean
  fontSize?: number; weight?: number; textAlign?: 'left' | 'center' | 'right'
}
export type DragEvent = { phase: 'down' | 'move' | 'up' | 'cancel'; x: number; y: number }
export const useViewport = useWindowDimensions
const layered = React.createContext(false)
const styles = StyleSheet.create({
  container: { pointerEvents: 'box-none' },
  decoration: { pointerEvents: 'none' },
  drag: { pointerEvents: 'auto', userSelect: 'none', touchAction: 'none' },
  grid: { backgroundImage: 'radial-gradient(circle, #cdd6d3 1px, transparent 1px)', backgroundSize: '22px 22px' }
})
const align = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch', 'space-between': 'space-between' }
function useLayout(p: Props) {
  const overlay = React.useContext(layered)
  const a = p.padding
  const padding = typeof a === 'number' ? { padding: a } : a && {
    paddingTop: a[0], paddingRight: a[1], paddingBottom: a[2] ?? a[0], paddingLeft: a[3] ?? a[1]
  }
  return {
    position: p.absolute || overlay ? 'absolute' : 'relative', top: p.top, left: p.left,
    width: p.width, height: p.height, flexGrow: p.flex, gap: p.gap, ...padding,
    alignItems: align[p.align ?? 'start'], justifyContent: align[p.justify ?? 'start'],
    backgroundColor: p.background, borderColor: p.borderColor, borderWidth: p.borderWidth,
    borderRadius: p.radius, opacity: p.opacity,
    boxShadow: p.shadow && '0 ' + (p.shadowY ?? 0) + 'px 0 ' + p.shadow
  }
}
function font(p: Props) {
  return {
    fontFamily: '"Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif',
    fontSize: p.fontSize ?? 16, lineHeight: Math.ceil((p.fontSize ?? 16) * 1.3),
    fontWeight: String(p.weight ?? 400), textAlign: p.textAlign, color: p.color
  }
}

let cancelDrag: (() => void) | undefined
export function Window(p: Props & { title: string; onKey?: (key: string) => void }) {
  React.useEffect(() => {
    document.title = p.title
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Escape' && cancelDrag) { cancelDrag(); return }
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') p.onKey?.(e.key === ' ' ? 'Space' : e.key)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [p.title, p.onKey])
  return <View testID={p.testId} style={[styles.container, useLayout({ align: 'stretch', ...p }),
    { width: '100%', height: '100%', overflow: 'hidden' }]}>
    {p.children}
  </View>
}
export function Row(p: Props) {
  return <View testID={p.testId} style={[styles.container, useLayout(p), { flexDirection: 'row' }]}>
    <layered.Provider value={false}>{p.children}</layered.Provider>
  </View>
}
export function Stack(p: Props) {
  return <View testID={p.testId} style={[styles.container, useLayout(p), p.grid && styles.grid]}>
    <layered.Provider value>{p.children}</layered.Provider>
  </View>
}
export function Spacer(p: Props) {
  return <View style={[styles.decoration, useLayout({ flex: 1, ...p })]} />
}
export function Text(p: Props) {
  return <NativeText testID={p.testId} accessibilityLabel={p.label}
    accessibilityLiveRegion={p.live ? 'polite' : undefined} numberOfLines={1}
    style={[styles.decoration, useLayout(p), font(p)]}>{p.children}</NativeText>
}
export function Image(p: Props & { src: string }) {
  return <NativeImage testID={p.testId} accessibilityLabel={p.label} source={{ uri: 'assets/' + p.src }}
    resizeMode="stretch" style={[styles.decoration, useLayout(p)]} />
}
export function Button(p: Props & { disabled?: boolean; icon?: string; iconSize?: number; onPress(): void }) {
  const size = p.iconSize ?? 20
  return <Pressable testID={p.testId} accessibilityRole="button" accessibilityLabel={p.label}
    disabled={p.disabled} onPress={p.onPress}
    style={[useLayout(p), { alignItems: 'center', justifyContent: 'center', gap: 8, flexDirection: 'row' }]}>
    {p.icon && <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={p.icon} stroke={p.color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>}
    {!!p.children && <NativeText style={font(p)}>{p.children}</NativeText>}
  </Pressable>
}
export function Path(p: Props & { d: string; fill?: string; strokeWidth?: number }) {
  return <View testID={p.testId} style={[styles.decoration, useLayout(p)]}>
    <svg width={p.width} height={p.height} aria-hidden="true" overflow="visible">
      <path d={p.d} stroke={p.color} strokeWidth={p.strokeWidth ?? 1} fill={p.fill ?? 'none'}
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </View>
}

export function DragArea(p: Props & { cursor?: string; onDrag(event: DragEvent): void }) {
  const latest = React.useRef(p.onDrag)
  React.useLayoutEffect(() => { latest.current = p.onDrag })
  function start(e: React.PointerEvent<HTMLElement>) {
    if (!e.isPrimary || e.button !== 0 || cancelDrag) return
    e.preventDefault()
    // A card can move to the front during a gesture. The root stays mounted.
    const id = e.pointerId
    const scope = new AbortController()
    const { signal } = scope
    const point = (ev: { clientX: number; clientY: number }) => {
      const r = root.getBoundingClientRect()
      return { x: ev.clientX - r.left, y: ev.clientY - r.top }
    }
    let last = point(e)
    function finish(phase: 'up' | 'cancel') {
      if (signal.aborted) return
      scope.abort()
      cancelDrag = undefined
      root.style.cursor = ''
      if (root.hasPointerCapture(id)) root.releasePointerCapture(id)
      latest.current({ phase, ...last })
    }
    const cancel = () => finish('cancel')
    cancelDrag = cancel
    root.setPointerCapture(id)
    root.style.cursor = p.cursor === 'grab' ? 'grabbing' : p.cursor ?? 'default'
    root.addEventListener('pointermove', event => {
      if (event.pointerId !== id) return
      if (event.pointerType === 'mouse' && !(event.buttons & 1)) return cancel()
      last = point(event)
      latest.current({ phase: 'move', ...last })
    }, { signal })
    root.addEventListener('pointerup', event => {
      if (event.pointerId !== id) return
      last = point(event)
      finish('up')
    }, { signal })
    for (const name of ['pointercancel', 'lostpointercapture'] as const) {
      root.addEventListener(name, event => {
        if (event.pointerId === id && event.target === root) cancel()
      }, { signal })
    }
    window.addEventListener('blur', cancel, { signal })
    window.addEventListener('pagehide', cancel, { signal })
    document.addEventListener('visibilitychange', () => { if (document.hidden) cancel() }, { signal })
    latest.current({ phase: 'down', ...last })
  }
  return <View testID={p.testId} accessibilityLabel={p.label} onPointerDown={start}
    style={[styles.drag, useLayout(p), { cursor: p.cursor }]} />
}

const root = document.getElementById('app')!
document.body.style.margin = '0'
Object.assign(root.style, { width: '100vw', height: '100dvh' })
const components = { Window, Row, Stack, Button, Text, Image, Spacer, Path, DragArea }
const Nuo = {
  React, jsx, components, runtime: { useViewport },
  start(App: React.ComponentType, meta: { title: string }) {
    document.title = meta.title
    createRoot(root).render(<App />)
  }
}
// Measured bundles in the archived comparison still call the previous global.
Object.assign(globalThis, { Nuo, Paper: Nuo })
