// This file and palette.js are wrapped together by build.mjs. The exact same
// application runs in both realms without reaching into the DOM.
const { React, components: {Window, SceneView, Rect, Stack}, start } = globalThis.Nuo
const {createElement:h, useState, memo} = React
const thread = typeof WorkerGlobalScope === 'undefined' ? 'main' : 'worker'
const now = () => performance.timeOrigin + performance.now()
const count = 1000

function Part({trace, index}) {
  if (index === 0) trace.start = now()
  // Synthetic CPU budget in each function component. Neither a sleep nor a
  // one-piece loop in the input handler. The callback is a normal urgent update.
  const until = performance.now() + 1
  let value = index + 1
  do {
    for (let j = 0; j < 64; j++) value = Math.imul(value ^ j, 1664525) + 1013904223
  } while (performance.now() < until)
  trace.checksum ^= value
  trace.count++
  if (index === count - 1) trace.end = now()
  return null
}

const List = memo(function List({trace}) {
  return trace ? Array.from({length:count}, (_,index) => h(Part, {key:index, index, trace})) : null
})

function Picture({trace, reply}) {
  // A normal view ID carries the timings from the JS realm that actually
  // performed the work. No Worker messaging hooks or production modifications.
  const tag = ['timing',thread,trace?.start||0,trace?.end||0,trace?.count||0,reply].join('|')
  return [
    h(Stack, {key:'mark', testId:tag, absolute:true, width:0, height:0}),
    h(SceneView, {key:'scene', testId:'landscape', pixelated:true, viewBox:[0,0,50,20],
      label:'山谷与小屋', height:0, flex:1},
    Array.from({length:1000}, (_,i) => h(Rect, {
      key:i, id:i+1, x:i%50, y:Math.floor(i/50), width:1, height:1,
      fill:pixel(i, !!trace, !!reply),
    })))
  ]
}

function App() {
  const [trace, load] = useState(null)
  const [reply, respond] = useState(0)
  return h(Window, {
    title:'Nuo · 山谷', background:'#16273b',
    onKey(key) {
      if (key === 'Space') load({start:0, end:0, count:0, checksum:0})
      if (key === 'Enter') respond(now())
    },
  }, h(List, {trace}), h(Picture, {trace, reply}))
}
start(App, {id:'nuo-thread-demo',api:1,title:'Nuo · 山谷',width:600,height:240,minWidth:1,minHeight:1})
