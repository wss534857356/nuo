import { createElement } from 'react';
import { createScene } from './renderer.mjs';
import { Board } from './Board.mjs';
import bytes from './build/scene.wasm';

const el = id => document.getElementById(id);
const board = el('board');
const { input, memory, dispatch } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
function send(words) {
  if (words.length > 163) throw RangeError('Too many words');
  new Uint32Array(memory.buffer, input(), words.length).set(words);
  return dispatch(input(), words.length);
}

let revision, frontX;
const ui = createScene(words => {
  if (send(words) !== 0) throw Error('Snapshot rejected');
  revision = words[2];
  const rows = [words.slice(0, 3).join(' ')];
  el('shapes').replaceChildren();
  for (let i = 3; i < words.length; i += 5) {
    const row = words.slice(i, i + 5);
    const [id, x, y, w, h] = row;
    if (id === 9) frontX = x;
    rows.push(row.join(' '));
    // Rectangles in drawing order. Only numeric fields from the validated snapshot.
    const fill = id === 7 ? '#a4dac4' : '#ffb564';
    el('shapes').insertAdjacentHTML('beforeend',
      '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h +
      '" fill="' + fill + '" stroke="#183d36" stroke-width=".38"/>' +
      '<text x="' + (x + w - 3) + '" y="' + (y + h - 3) +
      '" text-anchor="end" fill="#183d36">' + id + '</text>');
  }
  el('packet').textContent = rows.join('\n');
  el('version').textContent = 'REV ' + revision + '  /  ' + words.byteLength + ' B';
  el('result').textContent = '第 ' + revision + ' 版已提交。图形 9 的横坐标为 ' + frontX + '。';
  el('move').textContent = frontX === 10 ? '移开图形 9' : '移回图形 9';
});

function click(x, y) {
  const id = x < 0 || y < 0 ? 0 : send([1, 2, revision, x, y]);
  el('hit').textContent = '(' + x + ', ' + y + ')  ' + (id ? '命中图形 ' + id : '没有命中图形') + '。';
  const pressed = ui.press(revision, id);
  el('action').textContent = pressed ? '触发图形 9 的回调，切换位置。' : '当前位置没有点击回调，状态保持不变。';
  if (!pressed) el('result').textContent = '没有新提交，继续使用第 ' + revision + ' 版。';
}
board.onclick = event => {
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(board.getScreenCTM().inverse());
  click(Math.floor(point.x), Math.floor(point.y));
};
el('probe').onclick = () => click(15, 15);
el('move').onclick = () => click(frontX + 5, 15);
ui.render(createElement(Board));
el('probe').disabled = el('move').disabled = false;
el('status').textContent = '本地 Wasm 已就绪';
