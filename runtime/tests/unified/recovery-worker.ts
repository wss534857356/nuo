// Test-only native replica. stdin/stdout carry raw RSC2 frames; faults stop
// this child without sending the remaining notifications for a submission.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import koffi from 'koffi'
import { decodeReplace, encodeFrame, FrameDecoder } from '@paper/protocol'

const [session, cut, expected] = process.argv.slice(2).map(Number)
const extension = process.platform === 'win32' ? 'dll' : process.platform === 'darwin' ? 'dylib' : 'so'
const lib = koffi.load(fileURLToPath(new URL('../../build/unified/scene.' + extension, import.meta.url)))
const create = lib.func('uint32_t rsc_create(uint32_t, uint32_t)')
const destroy = lib.func('void rsc_destroy(uint32_t)')
const input = lib.func('void* rsc_input(uint32_t)')
const stage = lib.func('int rsc_stage(uint32_t, uint32_t, uint32_t)')
const activate = lib.func('int rsc_activate(uint32_t, uint32_t)')
const hit = lib.func('uint32_t rsc_hit(uint32_t, uint32_t, float, float)')
const slot = create(session, 3)
assert.ok(slot)
const decoder = new FrameDecoder()
let count = 0
try {
  loop: for await (const chunk of process.stdin) {
    for (const bytes of decoder.push(chunk)) {
      const frame = decodeReplace(bytes)
      const { revision, view } = frame
      assert.equal(frame.session, session)
      assert.equal(view, 3)
      if (++count === 1) assert.equal(revision, 1)
      new Uint8Array(koffi.view(input(slot), bytes.length)).set(bytes)
      assert.equal(stage(slot, bytes.length, 1), 0)
      if (cut === 4 && revision === 4) {
        process.exitCode = 73 // staged in DLL, no notification reached JS
        break loop
      }
      process.stdout.write(encodeFrame({ kind: 2, session, view, revision }))
      if (cut === 3 && revision === 3) {
        process.exitCode = 73 // Applied reached JS, no Activated
        break loop
      }
      assert.equal(activate(slot, revision), 0)
      if (count === 1) assert.equal(hit(slot, revision, 15, 15), expected)
      process.stdout.write(encodeFrame({ kind: 3, session, view, revision }))
    }
  }
  decoder.finish()
} finally {
  destroy(slot)
}
