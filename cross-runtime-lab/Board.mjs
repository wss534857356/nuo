import { createElement as h, useState } from 'react';

// Shared by the standalone browser example and the three-way integration test.
export function Board() {
  const [moved, setMoved] = useState(false);
  return [
    h('rect', { key: 7, id: 7, x: 0, y: 0, width: 40, height: 40 }),
    h('rect', { key: 9, id: 9, x: moved ? 60 : 10, y: 10, width: 20, height: 20,
      onPress: () => setMoved(value => !value) })
  ];
}
