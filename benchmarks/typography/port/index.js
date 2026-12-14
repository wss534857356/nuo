// Adapter for the pinned @chenglou/pretext 1.0.0 prepared representation.
// Copyright (c) 2026 Pretext contributors. MIT, see LICENSE.pretext.
import { materializeLineRange } from '@chenglou/pretext'
import { getEngineProfile } from '../node_modules/@chenglou/pretext/dist/measurement.js'

const segmentsLimit = 16384, advancesLimit = 65536

function encode(p) {
  if (!p?.simpleLineWalkFastPath || p.items !== undefined || !p.segments ||
      !p.widths || !p.segmentFlags || !p.breakableFitAdvances) return null
  const n = p.widths.length
  if (!Number.isInteger(n) || n < 0 || n > segmentsLimit || p.segments.length !== n ||
      p.segmentFlags.length !== n || p.breakableFitAdvances.length !== n) return null
  for (const optional of [p.lineStartExtras, p.lineEndTrims, p.overflowLineEndTrims, p.breakableLineStartExtras]) {
    if (optional != null && optional.length !== n) return null
  }
  let total = 0
  for (let i = 0; i < n; i++) {
    const kind = p.segmentFlags[i] & 15
    const advances = p.breakableFitAdvances[i]
    if (kind > 2 || typeof p.segments[i] !== 'string') return null
    if (advances === null) continue
    if (kind !== 0 || !Number.isInteger(advances?.length) || advances.length <= 0) return null
    total += advances.length
    if (total > advancesLimit) return null
    const extras = p.breakableLineStartExtras?.[i]
    if (extras != null && extras.length !== advances.length) return null
  }
  const bytes = new Uint8Array(24 + 48 * n + 16 * total)
  const v = new DataView(bytes.buffer)
  v.setUint32(0, 0x31425450, true)
  v.setUint32(4, n, true)
  v.setUint32(8, total, true)
  v.setUint32(12, Number(p.overflowLineEndTrims != null), true)
  v.setFloat64(16, getEngineProfile().lineFitEpsilon, true)
  let g = 0
  for (let i = 0; i < n; i++) {
    const s = 24 + 48*i
    const advances = p.breakableFitAdvances[i]
    const extras = p.breakableLineStartExtras?.[i]
    v.setUint32(s, p.segmentFlags[i] & 15, true)
    v.setUint32(s+4, g, true)
    v.setUint32(s+8, advances?.length ?? 0, true)
    v.setFloat64(s+16, p.widths[i], true)
    v.setFloat64(s+24, p.lineStartExtras?.[i] ?? 0, true)
    v.setFloat64(s+32, p.lineEndTrims?.[i] ?? 0, true)
    v.setFloat64(s+40, p.overflowLineEndTrims?.[i] ?? 0, true)
    if (advances === null) continue
    for (let j = 0; j < advances.length; j++, g++) {
      const at = 24 + 48 * n + 16 * g
      v.setFloat64(at, advances[j], true)
      v.setFloat64(at+8, extras?.[j] ?? 0, true)
    }
  }
  return {bytes, capacity:n+total}
}

// Return null for the complex walker, missing segments, or oversized data.
// The caller explicitly decides whether to fall back to the original JS API.
export function compileLines(prepared, bridge) {
  if (!bridge) return null
  const packet = encode(prepared)
  if (!packet) return null
  const {bytes, capacity} = packet
  const native = !!bridge.PretextPrepare
  if (!native && !bridge.pt_prepare) return null
  const output = native ? new Uint8Array(24 * capacity) : null
  const data = native ? new DataView(output.buffer) : null
  const outputAddress = native ? 0 : bridge.pt_output() >>> 0
  const nativeCount = native && !!bridge.PretextCount
  function upload() {
    if (native) return bridge.PretextPrepare(bytes) >>> 0
    new Uint8Array(bridge.memory.buffer, bridge.pt_input() >>> 0, bytes.length).set(bytes)
    return bridge.pt_prepare(bytes.length) >>> 0
  }
  let handle = upload()
  if (!handle) return null

  function invoke(width, countOnly) {
    if (!native) return bridge.pt_walk(handle, width)
    if (countOnly && nativeCount) return bridge.PretextCount(handle, width)
    return bridge.PretextWalk(handle, width, output)
  }
  function walk(width, countOnly) {
    if (Number.isNaN(width)) width = Infinity
    let count = handle ? invoke(width, countOnly) : -1
    if (count === -1) {
      // Ring-buffer eviction, explicit disposal or a host reset. A live
      // closure owns the original immutable bytes and can upload them again.
      handle = upload()
      count = handle ? invoke(width, countOnly) : -1
    }
    if (!Number.isInteger(count) || count < 0 || count > capacity)
      throw new Error('Pretext numeric walker returned an invalid result: ' + count)
    return count
  }
  function lines(width) {
    const count = walk(width, false)
    const view = data ?? new DataView(bridge.memory.buffer, outputAddress, count * 24)
    const result = new Array(count)
    // materializeLineRange creates fresh public cursors, so the private
    // argument can be reused without aliasing previously returned lines.
    const range = {width:0, start:{segmentIndex:0,graphemeIndex:0}, end:{segmentIndex:0,graphemeIndex:0}}
    for (let i = 0, at = 0; i < count; i++, at += 24) {
      range.width = view.getFloat64(at, true)
      range.start.segmentIndex = view.getUint32(at+8, true)
      range.start.graphemeIndex = view.getUint32(at+12, true)
      range.end.segmentIndex = view.getUint32(at+16, true)
      range.end.graphemeIndex = view.getUint32(at+20, true)
      result[i] = materializeLineRange(prepared, range)
    }
    return result
  }
  lines.count = width => walk(width, true)
  lines.dispose = () => {
    if (!handle) return
    if (native) bridge.PretextRelease(handle)
    else bridge.pt_release(handle)
    handle = 0
  }
  return lines
}

export function resetBridge(bridge) {
  if (bridge?.PretextReset) bridge.PretextReset()
  else if (bridge?.pt_reset) bridge.pt_reset()
}
