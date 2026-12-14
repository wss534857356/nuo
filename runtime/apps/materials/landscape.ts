// Small original vector scene. Every run is a regular RSC2 rectangle.
// Stable IDs let the moving sun/reflections travel as an incremental patch.
export type Run = {id:number; x:number; y:number; width:number; height:number; fill:string}
export const view = [0,0,640,400] as const
export const panel = {x:162, y:138, width:316, height:124, radius:26}

function mix(a:string,b:string,t:number) {
  const channel=(at:number)=>parseInt(a.slice(at,at+2),16)*(1-t)+parseInt(b.slice(at,at+2),16)*t
  return '#'+[1,3,5].map(i=>Math.round(channel(i)).toString(16).padStart(2,'0')).join('')
}
function paint(seed:number) {
  const runs:Run[]=[]
  return {
    runs,
    rect(x:number,y:number,width:number,height:number,fill:string) {
      runs.push({id:seed++,x,y,width,height,fill})
    },
    ramp(y:number,height:number,a:string,b:string) {
      for(let h=0;h<height;h+=4) this.rect(0,y+h,640,4,mix(a,b,h/(height-4)))
    },
  }
}
export function landscape(night:boolean) {
  const sky=paint(1), front=paint(400), mark=paint(3000)
  let seed=271828
  function random() {seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  const colors=night
    ? ['#141D48','#5668AC','#F3A6A1','#6E6B9D','#424978','#242D58','#0B1832','#888DC0','#243354']
    : ['#6366AA','#F29287','#FFDA90','#CF7774','#A74F65','#583962','#242444','#FFB47A','#815180']
  const [top,middle,horizon,far,hill,near,ink,reflection,water]=colors
  sky.ramp(0,124,top,middle)
  sky.ramp(124,100,middle,horizon)
  sky.ramp(224,176,reflection,water)
  for(let i=0;i<48;i++) {
    const x=Math.floor(random()*320)*2, y=Math.floor(random()*54)*2
    sky.rect(x,y,2,2,night?'#FFF5C7C9':'#FFF9D858')
  }
  for(const [x,y,w] of [[0,56,84],[74,62,46],[498,86,164],[552,80,63],[306,45,70],[84,105,172],[156,99,40]]) {
    sky.rect(x,y,w,4,night?'#F4B5BA38':'#FFCC9C91')
    sky.rect(x+18,y+7,w*.67,2,'#FFEBA845')
  }
  function ridge(offset:number,amp:number,phase:number,color:string) {
    for(let x=0;x<640;x+=4) {
      const v=Math.abs(x-320)/320
      const y=4*Math.round((offset-amp*v+Math.sin(x/31+phase)*11+Math.sin(x/13+phase)*5+random()*7)/4)
      front.rect(x,y,4,Math.max(4,224-y),color)
    }
  }
  ridge(174,80,1.1,far)
  ridge(199,83,2.5,hill)
  ridge(214,60,5,near)
  for(let i=0;i<96;i++) {
    const x=Math.floor(random()*160)*4, y=228+Math.floor(random()*38)*4
    front.rect(x,y,8+Math.floor(random()*14)*4,2,i%2?'#FFF1CA3D':'#59265725')
  }
  function pine(x:number,y:number,h:number) {
    const unit=Math.max(2,Math.round(h/30))
    front.rect(x-unit,y-h,unit*2,h,ink)
    for(let level=0;level<3;level++) {
      for(let r=1;r<6;r++) {
        const radius=Math.ceil((r+level)*unit*.87)
        front.rect(x-radius,y-h+(level*5+r*2)*unit,radius*2,unit*2,ink)
      }
    }
  }
  for(const side of [0,1]) {
    for(let i=0;i<49;i++) {
      const x=side?636-i*4:i*4
      const y=Math.round((197+i*1.5+Math.sin(i/3)*3)/4)*4
      front.rect(x,y,4,276-y,ink)
      if(i%4===0) pine(x,y+3,Math.round((.4+random())*(63-i)))
    }
    for(let i=0;i<68;i++) {
      const x=side?636-i*4:i*4
      const h=Math.max(4,Math.round((94-i*1.5+Math.sin(i/4)*7+random()*6)/4)*4)
      front.rect(x,400-h,4,h,ink)
      if(i<33 && i%7===0) pine(x,408-h,Math.round((.7+random())*(65-i)))
    }
  }
  // Opaque foreground bars and lettering are painted AFTER the filter.
  for(const [letter,rows] of [
    ['N',['11001','11001','11101','10101','10111','10011','10011']],
    ['U',['10001','10001','10001','10001','10001','10001','01110']],
    ['O',['01110','10001','10001','10001','10001','10001','01110']]
  ] as const) {
    const x=252+'NUO'.indexOf(letter)*48
    rows.forEach((row,y)=>{
      for(const m of row.matchAll(/1+/g))
        mark.rect(x+m.index*8,172+y*8,m[0].length*8,8,'#FFFFFF')
    })
  }
  for(let side=0;side<2;side++) for(let i=0;i<4;i++)
    mark.rect((side?410:202)+i*8,200-[5,12,18,8][i],4,[10,24,36,16][i],'#FFF3DD')
  return {sky:sky.runs,front:front.runs,mark:mark.runs}
}

export function sun(center:number,night:boolean) {
  const {runs,rect}=paint(250)
  const color=night?'#F3FAFF':'#FFF4C6'
  for(let j=-14;j<14;j++){
    const half=2*Math.round(2*Math.sqrt(196-(j+.5)**2))
    rect(center-half,132+j*4,2*half,4,color)
  }
  for(let i=0;i<29;i++) {
    const half=Math.round((30-i)*(.9+.5*Math.sin(i*6.8)))
    rect(center-half+Math.round(Math.sin(i*2.6)*11),228+5*i,2*half+6,3,i%2?color+'AC':color+'71')
  }
  return runs
}
