// One unfiltered RGBA background asset. The native GPU material pass is
// responsible for the complete glass effect, including tint and lens optics.
import {W,H} from '../../benchmarks/flowboard/ten-k/model.js'

export function illustration(){
  const ctx=new OffscreenCanvas(W,H).getContext('2d')
  function gradient(x,y,u,v,colors){
    const g=ctx.createLinearGradient(x,y,u,v)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    return g
  }
  function circle(x,y,r,fill){
    ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fillStyle=fill;ctx.fill()
  }
  function fill(d,paint){
    ctx.fillStyle=paint;ctx.fill(new Path2D(d))
  }
  function stroke(d,paint,width){
    ctx.strokeStyle=paint;ctx.lineWidth=width;ctx.stroke(new Path2D(d))
  }
  ctx.fillStyle=gradient(30,0,1140,650,['#072e4a','#153e71','#284ea2','#8970c4'])
  ctx.fillRect(0,0,W,H)
  circle(819,253,182,gradient(780,75,860,429,['#fff4af','#ffb063','#f14c61']))
  for(let i=0;i<5;i++){
    ctx.beginPath();ctx.arc(819,253,203+i*22,0,2*Math.PI)
    ctx.lineWidth=1.4;ctx.strokeStyle='#fff3c449';ctx.stroke()
  }
  for(let x=84;x<285;x+=20)for(let y=72;y<202;y+=20)circle(x,y,2.2,'#d6fcfda8')
  fill('M0 435Q140 498 325 288T668 314Q918 650 1140 230V740H0Z',
    gradient(70,324,730,478,['#376eea','#839ffd','#9655d8']))
  fill('M0 308 C236 92 504 688 760 390 S1160 288 1310 242V740H0Z',
    gradient(80,198,1130,387,['#f34466','#ff7766','#fabb5b','#ff6265']))
  for(let j=0;j<10;j++)stroke('M-30 '+(321+j*11)+' C236 '+(72+j*14)+' 504 '+(665+j*10)+' 760 '+(368+j*10)+' S1160 '+(270+j*11)+' 1310 242','#ffe6be88',2.3)
  const sea='M-50 420 C182 745 365 119 608 364 S892 637 1200 347'
  fill(sea+'V800H-50Z',gradient(610,300,540,715,['#2dd0c3','#03677f','#142c65','#141b42']))
  const ribbons=gradient(35,414,1130,550,['#59b5ff','#6de5df','#e6ffb3','#35d2b4','#63c5fc'])
  for(let j=0;j<22;j++){
    ctx.save()
    ctx.translate(0,j*8.3)
    stroke(sea,ribbons,3.6)
    ctx.restore()
  }
  fill('M-10 684C252 706 317 471 572 620S961 709 1160 520V760H-10Z',
    gradient(50,710,1100,580,['#11458b','#2a2371','#592479','#af406a']))
  for(let i=0;i<16;i++){
    const x=78+66*i
    stroke('M'+x+' 684v-10','#cef8ff97',2)
    if(i%4===0)circle(x,663,3.5,'#fff6ba')
  }
  return ctx.getImageData(0,0,W,H)
}
