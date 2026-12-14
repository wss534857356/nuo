import type { Box, Presentation, Scene, Stamp } from './contract.ts'

const HEADER = 24
const MAGIC = 0x32435352 // ASCII RSC2 read as little-endian
export const MAX_BYTES = 128 * 1024
export const MAX_RECTS = 4096
export const MAX_U32 = 0xffff_ffff

export type Source = 1 | 2 | 3
export interface WireRect {
  id: number
  x: number
  y: number
  width: number
  height: number
  fill: string
  flags: number
}
export interface Replace extends Stamp {
  kind: 1
  viewBox: Box
  rects: readonly WireRect[]
}
export interface Mutation extends Stamp {
  kind: 6
  baseRevision: number
  finalCount: number
  removed: readonly number[]
  puts: readonly { index: number; rect: WireRect }[]
}
export type Notification = Stamp & (
  | { kind: 2 | 3 }
  | { kind: 4; code: number }
  | { kind: 5; nodeId: number; serial: number; source: Source }
)
export type Frame = Replace | Mutation | Notification

// A framing error poisons the byte stream. A bad snapshot has a known extent
// and only rejects this revision, leaving the last active snapshot intact.
export class ChannelError extends Error {}
export class Rejection extends Error {
  readonly code: number
  constructor(code: number, reason: string) {
    super('RSC2 rejected (' + code + '): ' + reason)
    this.code = code
  }
}

export function isId(n: number): boolean {
  return Number.isInteger(n) && n > 0 && n <= MAX_U32
}
function stampOK(s: Stamp) {
  return isId(s.session) && isId(s.view) && isId(s.revision)
}
export function sameStamp(a: Stamp, b: Stamp) {
  return a.session === b.session && a.view === b.view && a.revision === b.revision
}
function data(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}
function header(bytes: Uint8Array) {
  if (bytes.length < HEADER) throw new ChannelError('Truncated RSC2 header')
  const d = data(bytes)
  const kind = d.getUint16(4, true)
  const size = d.getUint32(8, true)
  const stamp = {
    session: d.getUint32(12, true), view: d.getUint32(16, true), revision: d.getUint32(20, true)
  }
  if (d.getUint32(0, true) !== MAGIC || d.getUint16(6, true) !== 0 ||
      !stampOK(stamp) || kind < 1 || kind > 6 || size > MAX_BYTES - HEADER ||
      (kind !== 1 && kind !== 6 && size !== (kind === 5 ? 12 : kind === 4 ? 4 : 0))) {
    throw new ChannelError('Invalid RSC2 header')
  }
  return { stamp, kind, length: HEADER + size }
}

// Bounded partial frame storage even when the sender fragments each byte.
export class FrameDecoder {
  private buffer = new Uint8Array(HEADER)
  private used = 0
  private closed = false

  push(chunk: Uint8Array): Uint8Array[] {
    if (this.closed) throw new ChannelError('Closed RSC2 channel')
    const frames: Uint8Array[] = []
    for (let offset = 0; offset < chunk.length;) {
      const n = Math.min(chunk.length - offset, this.buffer.length - this.used)
      this.buffer.set(chunk.subarray(offset, offset + n), this.used)
      this.used += n
      offset += n
      if (this.used !== this.buffer.length) continue
      if (this.used === HEADER) {
        this.closed = true // a broken header must never be resynchronized
        const { length } = header(this.buffer)
        this.closed = false
        if (length > HEADER) {
          const frame = new Uint8Array(length)
          frame.set(this.buffer)
          this.buffer = frame
          continue
        }
      }
      frames.push(this.buffer)
      this.buffer = new Uint8Array(HEADER)
      this.used = 0
    }
    return frames
  }

  finish() {
    this.closed = true
    if (this.used) throw new ChannelError('Truncated RSC2 frame')
  }
}

function geometry(box: Box) {
  if (box.length !== 4) throw new Rejection(1, 'incomplete geometry')
  for (let i = 0; i < 4; i++) {
    const value = box[i]
    if (!Number.isFinite(value) || Math.abs(value) > 1_000_000 || (i >= 2 && Math.fround(value) <= 0)) {
      throw new Rejection(1, 'invalid geometry')
    }
  }
}
function checkRect(r: WireRect, ids: Set<number>) {
  if (!isId(r.id) || ids.has(r.id) || (r.flags !== 0 && r.flags !== 1) ||
      typeof r.fill !== 'string' || !/^#[\da-f]{6}([\da-f]{2})?$/i.test(r.fill)) {
    throw new Rejection(1, 'invalid rectangle ' + r.id)
  }
  ids.add(r.id)
  geometry([r.x,r.y,r.width,r.height])
}
export function validateSnapshot(snapshot: Replace) {
  if (snapshot.rects.length > MAX_RECTS) throw new Rejection(3, 'too many rectangles')
  geometry(snapshot.viewBox)
  const ids = new Set<number>()
  for (const r of snapshot.rects) checkRect(r,ids)
}
function validateMutation(msg: Mutation) {
  if (!isId(msg.baseRevision) || msg.baseRevision >= msg.revision) throw new Rejection(2,'stale mutation base')
  if (!Number.isInteger(msg.finalCount) || msg.finalCount < 0) throw new Rejection(1,'invalid final count')
  if (Math.max(msg.finalCount,msg.removed.length,msg.puts.length) > MAX_RECTS) throw new Rejection(3,'too many rectangles')
  const ids = new Set<number>()
  for (const id of msg.removed) {
    if (!isId(id) || ids.has(id)) throw new Rejection(1,'invalid removal')
    ids.add(id)
  }
  let last = -1
  for (const {index,rect} of msg.puts) {
    if (!Number.isInteger(index) || index<=last || index>=msg.finalCount) throw new Rejection(1,'invalid put order')
    last=index
    checkRect(rect,ids)
  }
}
export function semanticsMatch(frame: Replace, table: Pick<Presentation, keyof Stamp | 'semantics'>) {
  if (!sameStamp(frame, table)) return false
  const ids = new Set(frame.rects.filter(r => r.flags === 1).map(r => r.id))
  for (const entry of table.semantics) {
    if (!ids.delete(entry.id) || entry.action !== 'press' ||
        typeof entry.label !== 'string' || !entry.label.trim()) return false
  }
  return ids.size === 0
}
function validateNotice(msg: Notification) {
  if (msg.kind === 2 || msg.kind === 3) return
  if (msg.kind === 4 && isId(msg.code) && msg.code <= 4) return
  if (msg.kind === 5 && isId(msg.nodeId) && isId(msg.serial) && isId(msg.source) && msg.source <= 3) return
  throw new ChannelError('Invalid RSC2 notification')
}

function writeRect(d:DataView, p:number, r:WireRect) {
  d.setUint32(p, r.id, true)
  d.setFloat32(p + 4, r.x, true)
  d.setFloat32(p + 8, r.y, true)
  d.setFloat32(p + 12, r.width, true)
  d.setFloat32(p + 16, r.height, true)
  // Four consecutive bytes in RGBA order.
  d.setUint32(p + 20, parseInt(r.fill.slice(1).padEnd(8, 'f'), 16), false)
  d.setUint32(p + 24, r.flags, true)
}
function readRect(d:DataView,p:number):WireRect {
  return {
    id:d.getUint32(p,true),x:d.getFloat32(p+4,true),y:d.getFloat32(p+8,true),
    width:d.getFloat32(p+12,true),height:d.getFloat32(p+16,true),
    fill:'#'+d.getUint32(p+20,false).toString(16).padStart(8,'0'),flags:d.getUint32(p+24,true)
  }
}
export function encodeFrame(msg: Frame): Uint8Array {
  if (!stampOK(msg)) throw new ChannelError('Invalid RSC2 stamp')
  if (msg.kind === 1) validateSnapshot(msg)
  else if (msg.kind === 6) validateMutation(msg)
  else validateNotice(msg)
  const size = msg.kind === 1 ? 20 + 28 * msg.rects.length :
    msg.kind===6 ? 16 + 4*msg.removed.length + 32*msg.puts.length :
    msg.kind === 5 ? 12 : msg.kind === 4 ? 4 : 0
  if (size > MAX_BYTES-HEADER) throw new Rejection(3,'frame exceeds capacity')
  const out = new Uint8Array(HEADER + size)
  const d = data(out)
  d.setUint32(0, MAGIC, true)
  d.setUint16(4, msg.kind, true)
  d.setUint32(8, size, true)
  d.setUint32(12, msg.session, true)
  d.setUint32(16, msg.view, true)
  d.setUint32(20, msg.revision, true)
  if (msg.kind === 1) {
    msg.viewBox.forEach((v, i) => d.setFloat32(24 + 4 * i, v, true))
    d.setUint32(40, msg.rects.length, true)
    let p = 44
    for (const r of msg.rects) {writeRect(d,p,r);p+=28}
  } else if (msg.kind === 6) {
    d.setUint32(24,msg.baseRevision,true)
    d.setUint32(28,msg.finalCount,true)
    d.setUint32(32,msg.removed.length,true)
    d.setUint32(36,msg.puts.length,true)
    let p=40
    for (const id of msg.removed) {d.setUint32(p,id,true);p+=4}
    for (const {index,rect} of msg.puts) {
      d.setUint32(p,index,true)
      writeRect(d,p+4,rect)
      p+=32
    }
  } else if (msg.kind === 4) d.setUint32(24, msg.code, true)
  else if (msg.kind === 5) {
    d.setUint32(24, msg.nodeId, true)
    d.setUint32(28, msg.serial, true)
    d.setUint32(32, msg.source, true)
  }
  return out
}

export function snapshot(stamp: Stamp, scene: Scene): Replace {
  if (scene.rects.length > MAX_RECTS) throw new Rejection(3, 'too many rectangles')
  return {
    ...stamp, kind: 1, viewBox: [...scene.viewBox],
    rects: scene.rects.map(({ id, x, y, width, height, fill, onPress }) => ({
      id, x, y, width, height, fill, flags: typeof onPress === 'function' ? 1 : 0
    }))
  }
}

export function encodeReplace(stamp: Stamp, scene: Scene): Uint8Array {
  return encodeFrame(snapshot(stamp, scene))
}

export function decodeFrame(bytes: Uint8Array): Frame {
  const { stamp, length, kind } = header(bytes)
  if (length !== bytes.length) throw new ChannelError('Mismatched RSC2 length')
  const d = data(bytes)
  if (kind === 1) {
    if (length < 44 || length !== 44 + 28 * d.getUint32(40, true)) {
      throw new Rejection(1, 'invalid rectangle count')
    }
    if (d.getUint32(40, true) > MAX_RECTS) throw new Rejection(3, 'too many rectangles')
    const f = (p: number) => d.getFloat32(p, true)
    const rects: WireRect[] = []
    for (let p = 44; p < length; p += 28) rects.push(readRect(d,p))
    const snapshot: Replace = { ...stamp, kind, viewBox: [f(24), f(28), f(32), f(36)], rects }
    validateSnapshot(snapshot)
    return snapshot
  }
  if (kind===6) {
    if (length<40) throw new Rejection(1,'truncated mutation')
    const n=d.getUint32(32,true), m=d.getUint32(36,true)
    if (length!==40+4*n+32*m) throw new Rejection(1,'invalid mutation length')
    const removed:number[]=[], puts:{index:number;rect:WireRect}[]=[]
    let p=40
    for (let i=0;i<n;i++,p+=4) removed.push(d.getUint32(p,true))
    for (let i=0;i<m;i++,p+=32) puts.push({index:d.getUint32(p,true),rect:readRect(d,p+4)})
    const patch:Mutation={...stamp,kind,baseRevision:d.getUint32(24,true),finalCount:d.getUint32(28,true),removed,puts}
    validateMutation(patch)
    return patch
  }
  const msg: Notification = kind === 5
    ? { ...stamp, kind, nodeId: d.getUint32(24, true), serial: d.getUint32(28, true),
        source: d.getUint32(32, true) as Source }
    : kind === 4 ? { ...stamp, kind, code: d.getUint32(24, true) } : { ...stamp, kind: kind as 2 | 3 }
  validateNotice(msg)
  return msg
}

export function decodeReplace(bytes: Uint8Array): Replace {
  const frame = decodeFrame(bytes)
  if (frame.kind !== 1) throw new ChannelError('Expected Replace')
  return frame
}
