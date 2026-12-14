import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, startTransition, use, useLayoutEffect, useState } from 'react';
import { createScene } from './renderer.mjs';
import { nativePort, processPort, wasmPort } from './transports.mjs';
import { Board } from './Board.mjs';

test('one React tree, Wasm + native FFI + child process', { timeout: 10000 }, async t => {
  const wasm = await wasmPort();
  const native = nativePort();
  const child = processPort();
  t.after(() => child.close());
  assert.ok(child.pid > 0 && child.pid !== process.pid);
  t.diagnostic('JS pid ' + process.pid + ' / C++ pid ' + child.pid);

  async function check(message, expected) {
    const buf = Uint32Array.from(message);
    const values = [wasm(buf), native(buf), await child.send(buf)];
    assert.deepEqual(values, [expected, expected, expected]);
    return values[0];
  }

  const queue = [];
  const ui = createScene(snapshot => queue.push(snapshot));
  ui.render(h(Board));
  assert.equal(queue.length, 1);
  const first = queue.shift();
  assert.equal(first.byteLength, 52);
  await check(first, 0);
  const hit = await check([1, 2, 1, 15, 15], 9);
  await check([1, 2, 1, 40, 40], 0);
  assert.ok(ui.press(1, hit)); // JS runs the handler, never the binary core.
  assert.equal(queue.length, 1);
  const second = queue.shift();
  await check(second, 0);
  await check([1, 2, 2, 15, 15], 7);
  await check([1, 2, 2, 60, 10], 9);
  t.diagnostic('2 commits of 52 bytes. At (15,15) all three returned 9 then 7.');

  assert.equal(ui.press(1, 9), false);
  await check(first, -2);                        // Old scene
  await check([1, 2, 1, 15, 15], -2);            // Old input
  await check([1, 1, 3, 7], -1);                 // Partial rectangle
  await check([1, 1, 3, 2, 0, 0, 5, 5, 2, 0, 0, 1, 1], -1); // Duplicate id
  await check([1, 2, 2, 15, 15], 7);             // Last valid scene survives
  const restarted = processPort();
  try {
    assert.equal(await restarted.send(second), 0);
    assert.equal(await restarted.send(Uint32Array.of(1, 2, 2, 15, 15)), 7);
  } finally {
    await restarted.close();
  }
  ui.render(null);
  assert.equal(queue.length, 1);
  await check(queue.shift(), 0);
  await check([1, 2, 3, 15, 15], 0);
});

test('a suspended transition publishes only after it can commit', { timeout: 5000 }, async () => {
  const gate = Promise.withResolvers();
  const attempted = Promise.withResolvers();
  const committed = Promise.withResolvers();
  const queue = [];
  const ui = createScene(packet => {
    queue.push(packet);
    if (queue.length === 2) committed.resolve();
  });
  function Wait() {
    attempted.resolve();
    use(gate.promise);
    return null;
  }
  function Preview() {
    const [show, setShow] = useState(false);
    // The new rectangle is built before the following sibling suspends.
    return [
      h('rect', { key: show ? 9 : 7, id: show ? 9 : 7, x: 0, y: 0, width: 10, height: 10,
        onPress: () => startTransition(() => setShow(true)) }),
      show && h(Wait, { key: 'wait' })
    ];
  }
  ui.render(h(Preview));
  assert.ok(ui.press(1, 7));
  await attempted.promise;
  assert.deepEqual(queue.map(packet => packet[3]), [7]);
  gate.resolve(true);
  await committed.promise;
  assert.deepEqual(queue.map(packet => packet[3]), [7, 9]);
  ui.render(null);
});

test('a JS layout effect need not wait for an IPC acknowledgement', { timeout: 5000 }, async t => {
  const child = processPort();
  t.after(() => child.close());
  const order = [];
  const replies = [];
  const ui = createScene(packet => {
    order.push('send');
    replies.push(child.send(packet).then(value => {
      assert.equal(value, 0);
      order.push('ack');
    }));
  });
  function Panel() {
    useLayoutEffect(() => { order.push('layout'); }, []);
    return h('rect', { id: 3, x: 0, y: 0, width: 1, height: 1 });
  }
  ui.render(h(Panel));
  await Promise.all(replies);
  assert.deepEqual(order, ['send', 'layout', 'ack']);
  t.diagnostic(order.join(' -> '));
  ui.render(null);
  await Promise.all(replies);
});
