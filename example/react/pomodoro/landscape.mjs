// Nuo's meadow, painted on a 640 x 180 pixel grid. No canvas or native tools.
// Rebuild from runtime/ with: node ../example/react/pomodoro/landscape.mjs
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const W = 640, H = 180
const pixels = new Int32Array(W * H).fill(-1)
const { round, floor, sqrt, sin, cos, abs, max, min } = Math
const clamp = n => max(0, min(1, n))
let seed = 17019
function random() {
  seed ^= seed << 13
  seed ^= seed >>> 17
  seed ^= seed << 5
  return (seed >>> 0) / 4294967296
}
const rand = (lo, hi) => lo + (hi - lo) * random()
const int = (lo, hi) => floor(rand(lo, hi + 1))
const pick = list => list[int(0, list.length - 1)]
function mix(a, b, t) {
  t = clamp(t)
  const channel = k => round(((a >> k) & 255) * (1 - t) + ((b >> k) & 255) * t) << k
  return channel(16) | channel(8) | channel(0)
}
function ramp(colors, amount, steps = 8) {
  const f = round(clamp(amount) * steps) / steps * (colors.length - 1)
  const i = min(floor(f), colors.length - 2)
  return mix(colors[i], colors[i + 1], f - i)
}
function dot(x, y, c) {
  x = round(x)
  y = round(y)
  if (x >= 0 && y >= 0 && x < W && y < H) pixels[y * W + x] = c
}
function color(x, y) {
  x = round(x)
  y = round(y)
  return x < 0 || y < 0 || x >= W || y >= H ? -1 : pixels[y * W + x]
}
function stroke(x, y, a, b, c) {
  const n = max(1, round(max(abs(a - x), abs(b - y))))
  for (let i = 0; i <= n; i++) dot(x + (a - x) * i / n, y + (b - y) * i / n, c)
}
function box(x, y, width, height, c) {
  const start = max(0, round(x)), end = min(W, round(x + width))
  if (end <= start) return
  for (let j = max(0, round(y)); j < min(H, round(y + height)); j++) {
    pixels.fill(c, j * W + start, j * W + end)
  }
}
function oval(x, y, rx, ry, c) {
  for (let j = -floor(ry); j <= ry; j++) {
    const w = round(rx * sqrt(1 - (j / (ry + 0.25)) ** 2))
    box(x - w, y + j, 2 * w + 1, 1, c)
  }
}
function polygon(points, c) {
  const ys = points.map(p => p[1])
  for (let y = floor(min(...ys)); y < max(...ys); y++) {
    const hits = []
    let [px, py] = points.at(-1)
    for (const [x2, y2] of points) {
      if ((py > y + 0.5) !== (y2 > y + 0.5)) hits.push(px + (x2 - px) * (y + 0.5 - py) / (y2 - py))
      px = x2
      py = y2
    }
    hits.sort((a, b) => a - b)
    for (let i = 0; i + 1 < hits.length; i += 2) box(hits[i], y, hits[i + 1] - hits[i], 1, c)
  }
}

// Cubic interpolation through the authored peaks, swales and bends.
function profile(knots) {
  const slope = knots.map(([x, y], i) => {
    const a = knots[i - 1], b = knots[i + 1]
    if (!a || !b || (y - a[1]) * (b[1] - y) <= 0) return 0
    return (b[1] - a[1]) / (b[0] - a[0])
  })
  return x => {
    if (x <= knots[0][0]) return knots[0][1]
    for (let i = 1; i < knots.length; i++) {
      const [x2, y2] = knots[i]
      if (x > x2) continue
      const [x1, y1] = knots[i - 1], d = x2 - x1, t = (x - x1) / d
      return y1 + (y2 - y1) * t * t * (3 - 2 * t) +
        d * t * (1 - t) * (slope[i - 1] * (1 - t) - slope[i] * t)
    }
    return knots.at(-1)[1]
  }
}
function cloud(x, y, k) {
  const puffs = [[0,0,15,3],[13,-3,10,5],[24,-4,7,7],[32,-9,11,10],
    [42,-14,13,14],[52,-8,10,8],[60,-5,8,6],[68,-2,9,4],[80,0,12,2]]
  for (const [dx,dy,rx,ry] of puffs) {
    oval(x + dx * k, y + dy * k, rx * k, ry * k, 0xffebbf)
  }
  for (const [dx,dy,rx,ry] of puffs) {
    oval(x + (dx - 1) * k, y + (dy - 2) * k, rx * k, ry * k, 0xfffdf2)
  }
  oval(x + 39 * k, y, 42 * k, 3 * k, 0xfffdf2)
  oval(x + 61 * k, y + 4 * k, 24 * k, k, 0xffedc7)
  box(x - 20 * k, y + k, 19 * k, 1, 0xfffdf2)
  box(x + 85 * k, y - 2 * k, 17 * k, 1, 0xfffdf2)
}
function mountains(points, palette, height, rough) {
  const top = profile(points)
  const edge = Array.from({ length: W }, (_, x) =>
    round(top(x) + rough * (sin(x * .28) + .55 * sin(x * .71) + rand(-.8, .8))))
  for (let x = 0; x < W; ++x) {
    const y0 = edge[x]
    const light = clamp((top(x - 7) - top(x + 7)) * .065 + .36)
    for (let y = y0; y < y0 + height + 42; y++) {
      const d = y - y0, u = (y - top(x)) / height
      const face = sin((x + d * .68) * .27) + .6 * sin((x + d * .84) * .58)
      const shine = light + (face > .6 ? .26 : face < -.45 ? -.23 : 0)
      dot(x, y, mix(mix(palette[0], palette[1], round(shine * 4) / 4),
        palette[2], round(u * 14) / 14))
    }
  }
  return edge
}
function pine(x, y, h, dark, light) {
  for (let j = 0; j < h; j++) {
    const w = max(0, round(j * .18 + sin(j * 2.3) * .7))
    const py = y + j - h
    box(x - w, py, w * 2 + 1, 1, dark)
    if (j < h * .83) box(x - w, py, w + int(0, 1), 1, light)
  }
}
function horizon() {
  cloud(55, 38, .92)
  cloud(196, 52, .57)
  cloud(328, 45, .65)
  cloud(469, 37, 1.06)
  mountains([[0,59],[47,39],[92,53],[122,44],[154,32],[185,48],[213,51],
    [234,63],[257,58],[305,70],[350,54],[388,59],[444,34],[471,41],
    [501,36],[543,51],[597,27],[640,52]], [0xaed5c9,0xcde2c6,0xedf0ce], 37, .68)
  mountains([[0,66],[38,53],[72,65],[108,50],[136,55],[172,49],[213,68],
    [258,72],[292,81],[332,73],[361,70],[398,55],[438,59],[490,47],
    [538,60],[594,40],[640,59]], [0x8ac2b8,0xa9d4bc,0xe2ecc0], 32, .9)
  for (const [x,y,w] of [[80,57,29],[140,63,31],[185,61,15],[230,72,30],[377,70,28],[507,55,44]]) {
    for (let i = -w; i <= w; i++) {
      const a = 1 - abs(i) / w
      for (let j = 0; j < 2; j++) {
        const c = color(i + x, y + j)
        if (c !== -1) dot(i + x, y + j, mix(c, 0xfffcd7, a * (j ? .35 : .67)))
      }
    }
  }
  const woods = mountains([[0,70],[66,64],[96,74],[139,66],[197,78],[235,81],
    [270,87],[311,90],[343,84],[381,76],[420,73],[471,69],[530,72],[583,59],[640,68]],
    [0x689e96,0x84baa2,0xc3dc9f], 28, 1)
  for (let x = 0; x < W; x += int(1, 4)) {
    const k = min(1, abs(x - 290) / 200)
    pine(x, woods[x] + 4, int(4, 6 + k * 7), mix(0x689e91,0x558d83,k),0x84b89a)
  }
}

const crest = profile([[0,108],[53,101],[150,109],[217,119],[288,121],[369,112],
  [433,102],[491,105],[550,110],[630,97],[640,98]])
const bend = profile([[103,421],[109,414],[114,392],[121,365],[126,371],[135,403],
  [142,414],[150,405],[160,379],[171,351],[182,335]])
const lane = profile([[103,4],[110,6],[118,13],[124,14],[136,19],[144,18],
  [152,24],[165,32],[180,37]])
const reserved = (x, y) => ((x - 256) / 52) ** 2 + ((y - 143) / 25) ** 2 < 1

function fields() {
  const lip = profile([[0,82],[70,78],[159,92],[204,86],[256,94],[290,92],[323,96],
    [390,89],[430,96],[530,82],[560,90],[620,83],[640,80]])
  const fold = profile([[0,104],[90,95],[169,100],[212,98],[281,107],[335,95],
    [371,98],[425,101],[508,93],[595,97],[640,92]])
  for (let x = 0; x < W; x++) {
    for (let y = round(lip(x)); y <= 125; ++y) {
      const stripe = sin((y - lip(x)) * .63 + x * .018)
      const d = y - fold(x)
      const c = d < 0 ? mix(0xa2cd83,0xe5e793,round(stripe * 3 + 4) / 7) :
        ramp([0xcada72,0xc3dc68,0x9ac862,0x87ba5f], d / 23, 9)
      dot(x, y, c)
    }
  }
  for (let i = 0; i < 310; ++i) {
    const x = int(2,638), y = round(rand(lip(x), 121))
    const c = mix(color(x,y), pick([0xf6f6a0,0x67a65d]), .4)
    box(x,y,int(1,11),1,c)
  }
  // Alternating strips of distant crops, running around the slope.
  for (let j = 0; j < 8; j++) {
    for (let i = 0; i < 23; ++i) {
      const x = 289 + j * 7 + i + j * i * .035
      dot(x, fold(x) + i * .52, j % 3 ? 0xa5c865 : 0xe4df78)
    }
  }
  for (let x = 0; x < W; x += int(2,6)) {
    const y = round(fold(x))
    if (x > 257 && x < 350) continue
    const h = int(1,4)
    oval(x, y - h, h + 1, h, 0x6aa76c)
    oval(x - 1, y - h - 1, h, h - 1, pick([0x85ba6a,0x9cc467]))
  }
  for (const [x, y] of [[182,94],[195,95],[206,94],[233,97],[336,94]]) {
    box(x - 1,y - 3,1,4,0x7b9661)
    oval(x - 1,y - 6,1,4,0x73a25d)
    box(x,y - 4,7,4,0xfee6a7)
    box(x+5,y - 3,3,3,0xc8bd7f)
    box(x+2,y - 2,1,2,0x9d8861)
    polygon([[x-1,y-3],[x+1,y-6],[x+6,y-6],[x+9,y-3]], x%2 ? 0xcd8861 : 0x94a38a)
    box(x+2,y-6,4,1,0xffce87)
  }
}

function grassland() {
  for (let x = 0; x < W; x++) {
    const y0 = round(crest(x)) + int(-1,0)
    for (let y = y0; y < H; y++) {
      const sun = .052 * sin(x * .042 + y * .16) + .05 * sin(x * .063 - y * .221)
      const d = (y - y0) / (H - y0)
      let c = ramp([0xd6e966,0xc4e75a,0xb8df50,0xa2d851,0x7ec657], d + sun, 13)
      if (reserved(x,y)) c = mix(c, 0xc2e65a, .38)
      dot(x,y,c)
    }
  }
  for (let i = 0; i < 790; i++) {
    const x = int(0,W-1), y = int(round(crest(x)) + 1,H-1)
    const width = int(1,16), c = color(x,y)
    if (reserved(x,y) && random() < .63) continue
    const mark = mix(c, pick([0xfff687,0xfff387,0x649c39]), reserved(x,y) ? .15 : .31)
    box(x, y, width, 1, mark)
    if (random() < .43) box(x+2, y+1, width*.48, 1, mark)
  }
}

function path() {
  for (let y = 103; y < H; y++) {
    const mid = bend(y), w = lane(y)
    const l = round(mid-w+rand(-1,1)), r = round(mid+w+rand(-1,1))
    for (let x = l; x <= r; x++) {
      const dist = min(x-l,r-x)
      let c = ramp([0xf5cf7f,0xf9df92,0xffe99f], dist / 7, 4)
      if (random() < .16) c = mix(c, 0xfff8bc, .52)
      if (dist === 0) c = x < mid ? 0xcbac58 : 0xd7be5b
      dot(x,y,c)
    }
    for (let t = 0; t < 3; t++) {
      const x = int(l+1,r-3)
      box(x,y,min(r-x,int(1,8)),1,pick([0xfff0ad,0xffed9d,0xf5d488]))
    }
  }
  for (let i = 0; i < 85; i++) {
    const y = int(108,H-1), x = bend(y) + rand(-.96,.96) * lane(y)
    const n = int(1, 1 + (y-103)/28)
    box(x,y,n,1,0xe9bd6a)
    if (n > 1) box(x,y-1,n-1,1,0xfff5b9)
  }
}

// A canopy is built from shadowed masses, sun-facing tufts and little sprays
// of backlit leaves. The same brush at a different scale paints the hedges.
const forest = [0x205c52,0x287454,0x398a50,0x549f48,0x79ba43,0xa1d442,0xc9e958,0xe5f879]
const hedge = [0x37794f,0x488e49,0x62a346,0x80bc40,0xabd540,0xcde84c,0xe1ee66,0xfaf589]
const distant = [0x478167,0x569963,0x70ac60,0x85c25c,0xa0d55f,0xc2e66a,0xddea77,0xeff89c]
function tuft(x, y, r, palette, level) {
  const h = r * rand(.64, .87)
  oval(x,y,r,h,palette[level])
  for (let n = 0; n < 8; n++) {
    const a = n * Math.PI / 4
    oval(x + cos(a)*r*.79, y + sin(a)*h*.8, r*.36, h*.43, palette[level])
  }
  for (let n = 0; n < 11; n++) {
    const a = rand(0,Math.PI*2), d = rand(.16,.86)
    const dx = cos(a)*d, dy = sin(a)*d
    const step = level + (dy + dx*.5 < -.15 ? 2 : 1)
    oval(x + r*(dx-.16), y + h*(dy-.22), r*rand(.22,.49), h*rand(.19,.49),palette[step])
  }
  for (let i = 0; i < r * 4; i++) {
    const a = rand(-3.6,2.6), d = rand(.36,1.32)
    const dx = d * cos(a), dy = d * sin(a)
    const u = round(x + r*dx), v = round(y + h*dy)
    const brightness = dy + dx*.56 < -.36 ? 2 : 0
    const mark = palette[level + brightness + int(0,1)]
    dot(u,v,mark)
    if (r > 5 && random() < .75) {
      dot(u+1,v,mark)
      dot(u+int(-1,1),v+1,mark)
    }
  }
  if (r > 4) {
    for (let i = 0; i < r*.58; i++) {
      const u = x+rand(-.96,.45)*r, v = y+rand(-1.19,-.33)*h
      box(u,v,int(1,2),1,palette[level+3])
      dot(u+1,v-1,palette[level+3])
    }
  }
}
function bush(x,y,r,palette = hedge,level = 1) {
  oval(x,y - r*.23,r,.37*r,palette[level])
  tuft(x+r*.51, y-r*.35,r*.43,palette,level)
  tuft(x-r*.52, y-r*.33,r*.43,palette,level+1)
  tuft(x-r*.04, y-r*.52,r*.59,palette,level+1)
}
function canopy(x,y,r,palette) {
  const groups = [
    [.42,.13,.55,0],[-.31,.18,.53,0],[.04,.42,.44,0],[.73,.13,.36,0],
    [-.71,.25,.32,1],[.51,.39,.27,0],[-.35,.39,.31,1],
    [.68,-.16,.36,1],[.32,.07,.33,1],[-.02,.1,.41,1],[-.5,.06,.43,2],
    [-.77,-.07,.33,2],[.25,-.35,.46,2],[.46,-.31,.28,2],
    [-.4,-.34,.35,3],[-.01,-.52,.45,3],[-.6,-.13,.21,4],[-.17,-.27,.28,3]
  ]
  for (const [dx,dy,rad,t] of groups) {
    tuft(x+dx*r,y+dy*r,rad*r*rand(.9,1.09),palette,t)
  }
}
function shade(x,y,rx,ry,strength=.56) {
  for (let j = -floor(ry); j <= ry; j++) {
    const w = round(rx * sqrt(1 - (j/ry)**2))
    const start = int(-3,1), end = w + int(-1,4)
    let d = rand(.65,.98)
    for (let i = -w + start; i <= end; i++) {
      if (random() < .16) d = random() < .13 ? .22 : rand(.85,1)
      const u = round(x+i), v = round(y+j)
      const c = color(u,v)
      if (c >= 0) dot(u,v,mix(c,0x327d4f,strength*round(d*8)/8))
    }
  }
}
function tree(x,y,h,r,palette=forest) {
  const tx = x - h*.04, ty = y - h
  const w = h*.052
  shade(x+r*.54,y+1,r*1.32,h*.095,.58)
  polygon([[x-w*1.7,y],[x-w,y-h*.17],[tx-w*.7,ty],[tx+w*.67,ty],
    [x+w,y-h*.12],[x+w*1.8,y]],0x674c35)
  stroke(tx,ty,x-w*.6,y,0xa87941)
  for (let j=0; j<4; j++) {
    const q = j % 2 ? 1 : -1
    const ex = tx+q*r*rand(.42,.72), ey=ty+rand(.02,.47)*r
    const by = y-h*rand(.43,.76)
    polygon([[x-w*.8,by],[ex,ey],[x+w*.68,by-h*.17]],0x714e33)
    stroke(x,by-2,ex,ey,0x8b6738)
  }
  canopy(tx,ty,r,palette)
}
function poplar(x,y,h) {
  shade(x+h*.13,y,h*.25,h*.044)
  box(x-1,y-h*.5,2,h*.5,0x74603b)
  for(let j=0;j<9;j++){
    const k=j/9
    tuft(x+rand(-1,1),y-h*(.22+.77*k),h*(.045+.085*sin(k*3.3)),forest,round(1+k*2.7))
  }
}
function fence(posts) {
  for (const [x,y,h] of posts) shade(x+h*.67,y+2,h*.72,h*.1,.47)
  for (let j=1; j<posts.length; j++) {
    const [x,y,h] = posts[j-1], [a,b,k] = posts[j]
    for(const p of [.32,.76]) {
      const ty=round(y-h*p), v=round(b-k*p)
      stroke(x,ty+2,a,v+2,0x835937)
      stroke(x,ty+1,a,v+1,0xb67e48)
      stroke(x,ty,a,v,0xe4ac68)
      stroke(x,ty-1,a,v-1,0xffda86)
      for(let l=0;l<4;l++) {
        const t=random()
        dot(x+(a-x)*t,ty+(v-ty)*t+1,0x98643d)
      }
    }
  }
  for (const [x,y,h] of posts) {
    const w = h>16 ? 3 : 2, c = y-h
    box(x-w,c,w*2,h,0x7e5235)
    box(x-w,c,w+1,h-1,0xcc8d53)
    stroke(x-w,c+1,x-w,y-3,0xffc57c)
    box(x-w,c,2*w-1,2,0xffdc93)
    box(x-w+1,c-1,2*w-3,1,0xffe5ac)
    box(x,c+7,1,h*.18,0xb37041)
    dot(x-1,y-h*.76,0x754330)
    dot(x-1,y-h*.32,0x754330)
  }
}

function grove() {
  for (const [x,y,h] of [[90,104,33],[101,108,41],[161,111,25],[167,111,37],
    [351,104,29],[361,103,21],[501,103,46],[513,104,58],[523,105,38],[559,111,51]]) poplar(x,y,h)
  for (const [x,y,h,r] of [[71,102,27,19],[111,112,45,30],[139,111,32,23],
    [182,111,17,12],[309,113,13,11],[378,102,25,21],[392,104,17,15],
    [489,107,35,25],[539,109,34,24],[571,104,25,18]]) {
    tree(x,y,h,r,(x===309||x===182)?distant:forest)
  }
  for (const [a,b,step] of [[4,162,9],[308,357,8],[379,417,8],[455,640,12]]) {
    for(let x=a; x<b; x+=step) {
      const r = rand(.42,.96)*step
      const y = round(crest(x))+1
      shade(x+1,y,r*1.34,1)
      bush(x,y,r, x<160||x>485?forest:hedge)
    }
  }
}

function windowPane(x, y, side) {
  box(x-1,y-1,11,12,0x704637)
  box(x,y,9,10,0xb57245)
  for (const dx of [0,5]) {
    for (const dy of [0,5]) {
      box(x+dx,y+dy,4,4,0x334f50)
      box(x+dx,y+dy+1,3,3,side?0x599490:0x559799)
      box(x+dx,y+dy+3,3,1,side?0x96b391:0xa8d6b1)
      dot(x+dx,y+dy+1,0xecfae0)
    }
  }
  box(x+4,y,1,10,0xf5c780)
  box(x,y+4,9,1,0xf9d499)
  box(x-2,y+10,13,1,0xffdd91)
  box(x-2,y+11,13,1,0xa6623c)
}
function cottage() {
  const timber=0x814b34, dark=0x603d32
  shade(466,108,43,6,.62)
  shade(443,107,36,3,.68)
  // Sunlit plaster and a deeper shaded wing.
  box(405,79,63,28,dark)
  box(406,80,30,24,0xffe8a7)
  polygon([[406,80],[421,58],[437,80]],0xffe8a7)
  box(438,80,29,24,0xe7ae6e)
  box(438,80,29,5,0xc28351)
  box(438,84,29,2,0xd59a5f)
  for (const x of [405,435,452,466]) {
    box(x,79,2,27,timber)
    box(x,87,1,16,0xb87548)
  }
  for (const x of [407,438,454]) {
    const w = x===407 ? 28 : 12
    box(x,103,w,3,0xb87b4d)
    for(let u=x;u<x+w-2;u+=4) box(u,103,3,2,pick([0xd49973,0xd5a377,0x997259]))
  }
  // Gable and window beams.
  box(406,78,31,2,timber)
  box(420,60,2,20,timber)
  stroke(411,76,421,79,0xcb8c52)
  stroke(431,76,421,79,0xb77143)
  box(417,68,8,9,0xb87b4d)
  box(418,69,6,7,dark)
  box(418,70,5,5,0x42747a)
  box(419,71,4,4,0x76afa4)
  box(420,69,1,7,0xffda88)
  box(418,72,6,1,0xffd98a)
  box(416,76,10,1,timber)
  windowPane(410,87,false)
  windowPane(441,88,true)
  windowPane(456,88,true)
  // The glazed front door, stoop and hanging lantern.
  box(422,86,11,19,timber)
  box(423,87,9,17,dark)
  box(424,88,7,16,0x367363)
  box(424,89,1,15,0x599153)
  box(425,89,5,6,0xbac99d)
  box(426,90,4,4,0x64a39a)
  box(427,89,1,6,0xf1dc9b)
  box(425,91,5,1,0xf1dc9b)
  box(426,98,1,5,0x215a51)
  box(429,98,1,5,0x215a51)
  dot(430,97,0xffe294)
  box(420,84,14,2,0x9b5038)
  box(421,83,12,1,0xff9053)
  box(420,85,14,1,dark)
  box(420,104,14,2,0xe7c183)
  box(419,106,16,2,0xa57f59)
  box(419,106,16,1,0xffde94)
  box(420,89,1,4,timber)
  box(420,90,1,2,0xffc142)
  // Ridge and tile rows. A dark eave, orange clay pans and sunlit lips.
  polygon([[419,56],[454,56],[473,82],[436,82]],0x81402b)
  for (let row=0;row<23;++row) {
    const y=56+row, x=420+round(row*.72)
    const shades=[0xff9252,0xf07443,0xdf5633,0xb9442d]
    box(x,y,35,1,shades[row%4])
    for (let j=1; j<35; j+=4) {
      dot(x+j,y,pick([0xe45736,0xd15532,0xd7492e]))
      if(row%4!==3) dot(x+j+1,y,row%4?0xff8952:0xffb35a)
    }
  }
  box(437,79,35,1,0xee7741)
  box(436,80,37,2,0x8c3926)
  box(436,82,37,1,dark)
  for(let x=438;x<471;x+=4)box(x,82,2,2,timber)
  box(419,55,36,2,0xaa3c28)
  box(420,54,35,2,0xffab55)
  box(420,55,35,1,0xf67339)
  // Overhanging rake boards.
  for(let i=0;i<=20;i++){
    const dy=round(i*1.18)
    box(421-i,55+dy,2,5,dark)
    box(421-i,54+dy,2,3,0xd9532f)
    box(421-i,53+dy,2,2,0xff9d4d)
    box(420+i,56+dy,2,5,dark)
    box(420+i,55+dy,2,3,0xec6232)
    box(420+i,54+dy,2,2,0xffb858)
  }
  box(399,79,6,2,0xa94429)
  box(399,78,6,1,0xff9e4a)
  // Chimney masonry.
  box(446,45,8,17,0x8f452f)
  box(446,46,5,15,0xd56737)
  for(let j=0;j<5;j++){
    box(446,47+3*j,5,1,0xf79c58)
    box(446+(j%2)*2,48+3*j,1,2,0xffad68)
  }
  box(445,43,10,3,0x934535)
  box(445,42,10,2,0xffc575)
  box(445,44,7,1,0xe87640)
  for (const [x,y,rx,ry] of [[450,39,1,2],[451,37,2,2],[454,34,3,2],[458,31,3,2],
    [461,28,4,2],[465,25,4,3],[471,23,5,3],[477,22,3,1]]) {
    oval(x,y,rx,ry,0xfffcdf)
    box(x-rx/2,y-1,rx,1,0xffffff)
  }
  // A tucked-in garden, and the mailbox by the path.
  for (const [x,y,r] of [[396,105,9],[403,107,6],[412,107,4],[438,109,4],[465,108,6],[475,107,10]]) {
    bush(x,y,r,forest,1)
    for(let j=0;j<r*.7;j++){
      const u=x+int(-r*.75,r*.75),v=y-int(1,r*.8)
      box(u,v,2,1,pick([0xff9051,0xffec77,0xfffbd0]))
      dot(u,v+1,0xc86236)
    }
  }
  box(399,102,2,9,0x8a5035)
  box(399,102,1,8,0xdfaa62)
  box(396,99,8,5,0x863b30)
  box(396,98,6,5,0xd94329)
  box(397,97,6,2,0xff7142)
  box(397,100,4,1,0xffe7ae)
}

function frameTree(x,y,sign) {
  const pt = (u,v) => [x + u*sign, y - v]
  const bark = (points,c) => polygon(points.map(([u,v])=>pt(u,v)),c)
  bark([[-24,-3],[-9,13],[-10,39],[-20,72],[-15,105],[0,101],[6,81],[14,68],[11,40],[8,19],[21,1]],0x443e31)
  bark([[-16,0],[-4,28],[-11,72],[-8,84],[0,74],[9,82],[5,45],[2,22],[10,1]],0x805739)
  bark([[0,6],[4,30],[1,55],[7,78],[9,59],[8,36],[5,23],[11,3]],0xb37b42)
  bark([[6,44],[7,74],[29,84],[49,100],[59,98],[31,76],[19,68]],0x503f2d)
  bark([[7,61],[26,78],[45,89],[32,76],[16,66]],0x906039)
  bark([[29,77],[43,90],[58,107],[54,93],[41,84],[59,84],[69,91],[62,81],[38,80]],0x594932)
  bark([[7,57],[13,66],[34,95],[24,92],[16,77]],0x664533)
  for(let i=0;i<30;i++){
    const h=rand(3,57),u=rand(-6,7)
    stroke(...pt(u,h),...pt(u+rand(-2,1),h+rand(2,13)),pick([0x553e2d,0x9a7142,0x99693b]))
  }
  const crowns = sign === 1
    ? [[-8,99,36],[31,106,26],[53,90,20],[72,98,18],[48,111,14],
       [9,111,22],[9,87,19],[-18,79,26],[42,103,16],[19,97,23]]
    : [[-11,101,32],[22,97,30],[48,91,18],[64,102,16],[51,107,15],
       [14,107,23],[7,81,18],[-16,71,23],[35,110,18],[19,93,21]]
  // Keep an irregular upper silhouette when the image is placed at the
  // foot of a taller cream sky. No flat cut through the tree crowns.
  for(const [dx,dy,r] of crowns) canopy(...pt(dx,min(dy,y-6-1.02*r)),r,forest)
  for(const [dx,dy,r] of [[63,86,11],[71,92,9],[48,104,13],[36,91,13],[17,81,9]]) {
    bush(...pt(dx,dy),r,forest,0)
  }
}

function blades(x,y,h,shade=0) {
  const greens=[0x286549,0x448a42,0x649f34,0x89ba36,0xaed841,0xdbe955,0xf7f47a]
  for (let i=0;i<int(3,6);i++) {
    const dx=rand(-1,1), k=rand(.43,1.25)
    const px=x+dx*h*k, py=y-h*(1-.57*abs(dx))*k
    const base=int(1,4)-shade
    stroke(x+dx,y,px,py,greens[base])
    if(h>6) stroke(x+dx+1,y,px,py+1,greens[base+1])
    dot(px,py,greens[base+2])
  }
}
function flower(x,y,h,petal) {
  const tipY=y-h, tipX=x+int(-2,2)
  stroke(x,y,tipX,tipY,0x619737)
  dot(x-1,y-1,0x518f37)
  dot(x+1,y-2,0xa6cc32)
  if(h<5) {
    box(tipX,tipY,2,1,petal)
    dot(tipX+1,tipY+1,0xeaaa39)
    return
  }
  for(const [dx,dy] of [[-1,0],[0,-1],[1,0],[0,1]]) {
    dot(tipX+dx,tipY+dy,petal)
    if(h>9)dot(tipX+2*dx,tipY+2*dy,petal)
  }
  dot(tipX,tipY,0xffb735)
}
function details() {
  for(let i=0;i<590;i++){
    const x=int(0,639), y=int(round(crest(x))+4,H-1)
    if (reserved(x,y) || abs(x-bend(y))<lane(y)+2) continue
    const h = max(1,round((y-90)*rand(.018,.055)))
    if (random()<.23) flower(x,y,h,pick([0xfff9cb,0xffee54,0xffdf40]))
    else blades(x,y,h)
  }
  for(let i=0;i<115;i++){
    const y=int(110,H-1), dir=pick([-1,1])
    const x=round(bend(y)+dir*(lane(y)+rand(.4,5)))
    if(reserved(x,y))continue
    blades(x,y,rand(1,3.8))
  }
  for (const [x,y,h] of [[0,155,23],[22,154,20],[52,151,15],[75,149,13],[103,145,8],
    [553,144,11],[570,145,16],[600,145,19],[630,143,35]]) {
    bush(x,y,h,forest,0)
  }
  for(let x=0;x<W;x+=int(2,5)) {
    const k=clamp(1-min(x,W-x)/210)
    if(!k && (x<403||x>544)) continue
    const y=180-int(0,round(20*k*k))
    blades(x,y,rand(3,8)+k*rand(1,13),1)
  }
  for(const [x,y,n,h] of [[37,169,12,12],[84,159,11,9],[139,169,12,9],[191,144,8,7],
    [211,177,9,6],[282,174,8,5],[325,145,8,5],[366,179,8,8],[451,151,11,7],
    [499,130,8,5],[523,168,10,10],[581,158,13,9],[621,173,15,15]]) {
    for(let j=0;j<n*2;j++) blades(x+int(-17,17),y+int(-3,7),rand(h*.25,h*.73))
    for(let j=0;j<n;++j) flower(x+int(-15,15),y+int(-5,7),int(h*.6,h*1.3),
      pick([0xfffcdb,0xffffff,0xfffdf6,0xffed58,0xffce2c,0xff773f]))
  }
}

function finishingTouches() {
  // A sunlit apron between the front step and the narrow end of the path.
  polygon([[419,108],[434,108],[429,110],[417,111],[410,112],[412,109]],0xf1ce79)
  box(416,109,12,1,0xffe6a3)
  box(419,110,5,1,0xe6b96a)
  // Tiny tiles, flowers on the sill, and ivy climbing the corner post.
  box(409,98,11,1,0x99482e)
  box(410,99,9,1,0xed8854)
  for(const x of [410,413,416,418]) {
    box(x,97,2,1,0x69a244)
    dot(x,96,x<414?0xff6b36:0xfff5d0)
  }
  for (const [x,y] of [[467,99],[466,97],[467,95],[466,93],[467,91],[468,97],[465,99],[465,96]]) {
    box(x,y,2,2,0x4e863b)
    dot(x,y,0xa8cf42)
  }
  // A few wisps follow the valley floor. Keep the surrounds of the clock clear.
  for (const [x,y,len] of [[229,76,28],[243,77,26],[275,84,32],[308,79,13],[336,78,21]]) {
    for (let i=0; i<len; ++i) {
      const c = color(x+i,y)
      if(c >= 0) dot(x+i,y,mix(c,0xfffacc,.46*sin(i*Math.PI/len)))
    }
  }
}

horizon()
fields()
grassland()
path()
grove()
cottage()
fence([[23,126,18],[48,123,19],[78,121,16],[103,124,17],[128,128,17],
  [152,127,16],[174,126,15],[194,123,13],[211,122,12]])
fence([[475,113,10],[491,116,12],[509,119,14],[531,124,15],[553,127,16],[579,130,17],[607,129,18]])
shade(20,144,107,21,.61)
shade(625,145,93,23,.61)
frameTree(26,141,1)
frameTree(625,139,-1)
details()
finishingTouches()

function u32(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n >>> 0)
  return b
}
function chunk(tag, content) {
  const body = Buffer.concat([Buffer.from(tag),content])
  let crc = -1
  for(const b of body) {
    crc ^= b
    for(let i=0; i<8; i++) crc = (crc>>>1) ^ ((crc&1)?0xedb88320:0)
  }
  return Buffer.concat([u32(content.length),body,u32(~crc)])
}
function png(left=0,width=W,zoom=1,background=-1) {
  const w = width * zoom, h = H * zoom
  const raw = Buffer.alloc(h * (w * 4 + 1))
  let i = 0
  for(let y=0;y<h;y++) {
    i++
    for (let x=0;x<w;x++) {
      const c = pixels[floor(y/zoom)*W + left + floor(x/zoom)]
      const rgb = c < 0 ? background : c
      raw[i++] = rgb >> 16
      raw[i++] = rgb >> 8
      raw[i++] = rgb
      raw[i++] = rgb < 0 ? 0 : 255
    }
  }
  return Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    chunk('IHDR',Buffer.concat([u32(w),u32(h),Buffer.from([8,6,0,0,0])])),
    chunk('IDAT',deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))
  ])
}
if(process.argv[2]==='--wide') process.stdout.write(png(0,W,2,0xfff4da).toString('base64'))
else if(process.argv[2]==='--phone') process.stdout.write(png(160,320,3,0xfff4da).toString('base64'))
else writeFileSync(new URL('assets/meadow.png',import.meta.url),png())
