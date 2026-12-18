import { join } from 'node:path'
import { openWindow } from './node.ts'
import type { ComponentType } from 'react'

function trace(data: object) {
  if (process.env.REACT_CPUI_TRACE === '1') process.stdout.write(JSON.stringify(data) + '\n')
}
export function start(Demo: ComponentType, Gallery?: ComponentType) {
  const gallery = Gallery && process.argv.includes('--gallery')
  const win = openWindow(gallery && Gallery ? <Gallery /> : <Demo />, {
    executable: join(__dirname, 'react-cpui.exe'),
    title: Gallery ? 'React CPUI · ' + (gallery ? 'Components' : 'Focus planner') : 'React CPUI',
    onCommit: c => trace({ type: 'commit', ...c }),
    onEvent: e => trace({ type: 'event', ...e }),
  })
  trace({ type: 'window', pid: win.pid })
  win.closed.catch(error => { console.error(error); process.exitCode = 1 })
}
