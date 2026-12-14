import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { endianness } from 'node:os';
import koffi from 'koffi';

if (endianness() !== 'LE') throw Error('This experiment requires a little-endian machine');
const win = process.platform === 'win32';
const ext = win ? '.dll' : process.platform === 'darwin' ? '.dylib' : '.so';

export async function wasmPort() {
  const { instance } = await WebAssembly.instantiate(await readFile('build/scene.wasm'));
  const { memory, input, dispatch } = instance.exports;
  return words => {
    if (words.length > 163) throw RangeError('Too many words');
    new Uint32Array(memory.buffer, input(), words.length).set(words);
    return dispatch(input(), words.length);
  };
}

export function nativePort() {
  // Koffi is only a test adapter for Node. On mobile this boundary can use JSI.
  const lib = koffi.load('./build/scene' + ext);
  const dispatch = lib.func('int dispatch(const uint32_t *data, uint32_t count)');
  return words => dispatch(words, words.length);
}

// A pipe read need not end at a message boundary.
async function* replies(stream) {
  let pending = Buffer.alloc(0);
  for await (const chunk of stream) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      yield pending.readInt32LE();
      pending = pending.subarray(4);
    }
  }
  if (pending.length) throw Error('Partial worker reply');
}

export function processPort() {
  const worker = spawn(win ? './build/worker.exe' : './build/worker', [], {
    stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true
  });
  const stream = replies(worker.stdout);
  const closed = once(worker, 'close');
  return {
    pid: worker.pid,
    async send(words) {
      const frame = Buffer.alloc(4 + words.byteLength);
      frame.writeUInt32LE(words.length);
      frame.set(new Uint8Array(words.buffer, words.byteOffset, words.byteLength), 4);
      worker.stdin.write(frame);
      const { value, done } = await stream.next();
      if (done) throw Error('Worker exited without replying');
      return value;
    },
    async close() {
      worker.stdin.end();
      const { done } = await stream.next();
      const [code] = await closed;
      if (!done || code !== 0) throw Error('Unexpected worker shutdown: ' + code);
    }
  };
}
