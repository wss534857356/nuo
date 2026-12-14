import type { Core } from '@paper/protocol'
// PDG1 has an independent fixed-size scratch region even in large PUI builds.
const dragInputLimit = 114_740
export interface BrowserCore extends Core {
  layout(input: Uint8Array, output: Uint8Array): number
  text(input: Uint8Array, output: Uint8Array): number
  drag: {
    begin(input: Uint8Array): number
    move(x: number, y: number, output: Uint8Array): number
    end(): void
  }
}

interface NativeExports {
  memory: WebAssembly.Memory
  pui_input(): number
  pui_output(): number
  pui_layout(length: number): number
  ptx_input(): number
  ptx_output(): number
  ptx_layout(length: number): number
  pdg_input(): number
  pdg_output(): number
  pdg_begin(length: number): number
  pdg_move(x: number, y: number): number
  pdg_end(): void
  rsc_version(): number
  rsc_capabilities(): number
  rsc_create(session: number, view: number): number
  rsc_destroy(slot: number): void
  rsc_input(slot: number): number
  rsc_stage(slot: number, length: number, valid: number): number
  rsc_activate(slot: number, revision: number): number
  rsc_abort(slot: number, revision: number): number
  rsc_hit(slot: number, revision: number, x: number, y: number): number
}

function bind(instance: WebAssembly.Instance): BrowserCore {
  const api = instance.exports as unknown as NativeExports
  let dragLength = 0
  function end() {
    dragLength = 0
    api.pdg_end()
  }
  return {
    text(input, output) {
      if (input.length > 131_104) return 4
      if (input.length < 32) return 1
      const header = new DataView(input.buffer, input.byteOffset, input.byteLength)
      if (header.getUint32(0, true) !== 0x31585450) return 1
      const count = header.getUint32(4, true)
      if (count > 16_384) return 4
      if (input.length !== 32 + count * 8 || output.length !== 16 + (count + 1) * 24) return 1
      const ptr = api.ptx_input() >>> 0
      new Uint8Array(api.memory.buffer, ptr, input.length).set(input)
      const status = api.ptx_layout(input.length)
      if (status) return status
      const result = api.ptx_output() >>> 0
      const lines = new DataView(api.memory.buffer, result, 4).getUint32(0, true)
      if (!lines || lines > count + 1) return 1
      output.set(new Uint8Array(api.memory.buffer, result, 16 + lines * 24))
      return 0
    },
    drag: {
      begin(input) {
        if (input.length < 52 || input.length > dragInputLimit) {
          end()
          return 1
        }
        const address = api.pdg_input() >>> 0
        new Uint8Array(api.memory.buffer, address, input.length).set(input)
        const status = api.pdg_begin(input.length)
        dragLength = status === 0 ? 8 + (input.length - 52) / 28 * 96 : 0
        return status
      },
      move(x, y, output) {
        if (!dragLength) return 3
        if (output.length !== dragLength) {
          end()
          return 1
        }
        const status = api.pdg_move(x, y)
        if (status !== 0) { dragLength = 0; return status }
        output.set(new Uint8Array(api.memory.buffer, api.pdg_output() >>> 0, dragLength))
        return 0
      },
      end,
    },
    layout(input, output) {
      if (input.length > 16 + 4096 * 88 || output.length > 4096 * 16) return 4
      const ptr = api.pui_input() >>> 0
      new Uint8Array(api.memory.buffer, ptr, input.length).set(input)
      const status = api.pui_layout(input.length)
      if (status === 0) {
        const count = new DataView(input.buffer,input.byteOffset,input.byteLength).getUint32(4,true)
        if (output.length !== count * 16) return 1
        output.set(new Uint8Array(api.memory.buffer,api.pui_output() >>> 0,output.length))
      }
      return status
    },
    version: () => api.rsc_version(),
    capabilities: () => api.rsc_capabilities(),
    create: (session, view) => api.rsc_create(session, view) >>> 0,
    destroy: slot => api.rsc_destroy(slot),
    stage(slot, bytes, valid) {
      if (bytes.length > 131072) return -1
      const address = api.rsc_input(slot) >>> 0
      if (!address) return -2
      new Uint8Array(api.memory.buffer, address, bytes.byteLength).set(bytes)
      return api.rsc_stage(slot, bytes.byteLength, Number(valid))
    },
    activate: (slot, revision) => api.rsc_activate(slot, revision),
    abort: (slot, revision) => api.rsc_abort(slot, revision),
    hit: (slot, revision, x, y) => api.rsc_hit(slot, revision, x, y) >>> 0,
  }
}

export function fromWasm(bytes: Uint8Array): BrowserCore {
  return bind(new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(bytes))))
}

export async function loadWasm(bytes: ArrayBuffer): Promise<BrowserCore> {
  const result = await WebAssembly.instantiate(bytes)
  return bind(result.instance)
}
