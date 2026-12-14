import { Rect } from '@paper/components'
import type { View } from './clock.ts'

type Pose = 'idle' | 'reading' | 'rest' | 'happy'
const ink = '#482f31', shade = '#cb3931', red = '#f75537', sun = '#ff8251', cream = '#fff1c1'
const leaf = '#569b43', lime = '#abcf54', deep = '#365132'

function draw(pose: Pose) {
  const pixels = Array.from({length:40}, () => new Array<string>(40).fill(''))
  function box(x: number, y: number, w: number, h: number, c: string) {
    for(let row=y; row<y+h; row++) pixels[row].fill(c,x,x+w)
  }
  function sprite(x: number,y: number, lines: string[], colors: Record<string,string>) {
    lines.forEach((line,dy)=>[...line].forEach((key,dx)=>{
      if (colors[key]) box(x+dx,y+dy,1,1,colors[key])
    }))
  }
  box(6,37,28,2,'#40673454')
  box(10,39,20,1,'#40673444')
  const lift = pose==='happy' ? -2 : 0
  // Shoes
  for(const x of [10,22]) {
    box(x,32+lift,8,5,ink)
    box(x-1,34+lift,10,3,ink)
    box(x+1,34+lift,6,2,'#895046')
    box(x,37+lift,8,1,ink)
  }
  // Asymmetric dimple in the stem and a hand-stepped silhouette.
  const widths = [6,10,12,13,14,14,15,15,15,16,16,16,16,16,16,16,15,15,15,14,14,13,12,11,9,6]
  for (let i=0; i<widths.length; i++) {
    const half=widths[i], y=i+9+lift
    box(20-half,y,half*2,1,ink)
    if (i===0 || i===widths.length-1) continue
    const inside=Math.min(half-1,widths[i-1],widths[i+1])
    box(20-inside,y,inside*2,1,shade)
    if (i<22) box(20-inside,y,inside*2-(i>15?4:2),1,i<4?sun:red)
    if (i>=3 && i<19) box(20-inside,y,2,1,sun)
  }
  box(9,15+lift,3,2,cream)
  box(8,17+lift,2,2,cream)
  box(7,20+lift,1,1,cream)
  // Sprout
  sprite(8,1+lift+2,[
    '............kkk.........',
    '...kkkkk...kggk.kkkkk...',
    '....kllgkkkggkkkllgk....',
    '.....kllggkggkllggk.....',
    '......kkgllgglggkk......',
    '.....kkkllggggggkkk.....',
    '...kkgggggggggllllgkk...',
    '..kkkkkkgggkkgggkkkkkk..',
    '.......kgkk..kkggk......',
    '......kkk......kkk......',
  ],{k:deep,l:lime,g:leaf})
  for(const x of [12,24]) {
    box(x-2,24+lift,5,2,'#ff9873')
    if (pose === 'rest') {
      box(x,22,4,1,ink)
      box(x-1,21,1,1,ink)
    } else if (pose === 'happy') {
      box(x,21+lift,3,1,ink)
      box(x-1,22+lift,1,1,ink)
      box(x+3,22+lift,1,1,ink)
    } else {
      const y = pose === 'reading' ? 22 : 20
      box(x,y,3,4,ink)
      box(x,y,1,1,cream)
    }
  }
  box(19,26+lift,3,1,ink)
  box(18,25+lift,1,1,ink)
  box(22,25+lift,1,1,ink)
  if (pose === 'reading') {
    sprite(8,27,[
      'kkk.................kkk',
      'kppkkkkk.......kkkkkppk',
      'kpppppppkkk.kkkpppppppk',
      'kbbbbbbbbbbkbbbbbbbbbbk',
      'kggggggggggkggggggggggk',
      'kggggggggggkggggggggggk',
      '.kkkkkgggggkgggggkkkkk.',
      '......kkkkgkgkkkk......',
      '..........kkk..........',
    ], {k:ink,p:cream,b:'#82c5b9',g:'#3e887f'})
  }
  for (const x of [4,30]) {
    const y = (pose==='happy'?17:28)+lift
    box(x,y,6,4,ink)
    box(x+1,y-1,4,6,ink)
    box(x+1,y,4,3,sun)
    box(x+2,y-1,2,1,'#ffba7c')
  }
  if (pose==='happy') {
    for(const [x,y] of [[4,7],[35,4],[36,12]]) {
      box(x-2,y,5,1,'#ffae29')
      box(x,y-2,1,5,'#ffae29')
      box(x,y,1,1,cream)
    }
  }
  return pixels
}

// Share row boundaries across poses so each colored run has a stable wire ID.
const poses = {idle:draw('idle'),reading:draw('reading'),rest:draw('rest'),happy:draw('happy')}
const runs: {x:number,y:number,width:number}[] = []
for (let y=0; y<40; y++) {
  let left=0
  for (let x=1; x<=40; x++) {
    if (x===40 || Object.values(poses).some(p=>p[y][x-1]!==p[y][x])) {
      if (Object.values(poses).some(p=>p[y][left])) runs.push({x:left,y,width:x-left})
      left=x
    }
  }
}

export function poseOf(v: View): Pose {
  if (v.status==='finished') return 'happy'
  if (v.mode!=='focus') return 'rest'
  return v.status==='running' ? 'reading' : 'idle'
}
export function Mascot({pose}: {pose: Pose}) {
  return runs.map(({x,y,width}, i) =>
    <Rect key={i} id={i+1} x={x} y={y} height={1} width={width}
          fill={poses[pose][y][x] || '#00000000'} />)
}
