// A plain React app. Only the panel below reads the host's measurements.
{
  const {React,components:{Window,SceneView,Rect},runtime:{useViewport}}=globalThis.Nuo
  const h=React.createElement
  const button=id=>document.getElementById(id)
  const palette=[
    ['#17403e','#18504c','#1c655d','#258377','#43a490','#6fc3a8','#afe1c1','#f1edb2'],
    ['#28334c','#303f65','#3d5187','#486ead','#628ac4','#87b3e5','#aacefc','#f8ddd0']
  ]
  const steps=[[185,164],[287,139],[390,115],[490,118],[589,143],[685,185],[786,201],[878,155]]
  function Lab(){
    const {width,height}=useViewport()
    const [state,set]=React.useState({position:0,back:false,extras:[],theme:0,label:0})
    const {position,back,extras,theme,label}=state
    const advance=React.useCallback(()=>set(s=>({...s,position:(s.position+1)%steps.length})),[])
    React.useEffect(()=>{
      let nextId=1001
      button('move').onclick=advance
      button('layer').onclick=()=>set(s=>({...s,back:!s.back}))
      button('insert').onclick=()=>{
        const id=nextId++
        set(s=>s.extras.length>=12?s:{...s,extras:[...s.extras,id]})
      }
      button('remove').onclick=()=>set(s=>({...s,extras:s.extras.slice(0,-1)}))
      button('palette').onclick=()=>set(s=>({...s,theme:1-s.theme}))
      button('rename').onclick=()=>set(s=>({...s,label:s.label+1}))
    },[advance])
    React.useEffect(()=>{
      button('remove').disabled=!extras.length
      button('insert').disabled=extras.length>=12
    },[extras])
    const rects=[]
    for(let i=0;i<999;i++){
      const col=i%37,row=Math.floor(i/37)
      const x=col*26+20.5, y=row*14+12.5
      const wave=13+5*Math.sin(col*.218)+3*Math.sin(col*.41+1)
      const glow=Math.exp(-Math.pow((row-wave)/3,2))*.56+.34*(Math.cos(col*.19-row*.25)+1)/2
      const tone=Math.min(7,Math.floor(8*(glow+((i*37)%53)/530)))
      rects.push(h(Rect,{key:i+1,id:i+1,x,y,width:23,height:11,fill:palette[theme][tone]}))
    }
    const [x,y]=steps[position]
    const marker=h(Rect,{key:1000,id:1000,x,y,width:48,height:42,fill:'#ff8249ed',
      label:'移动方块 '+label,onPress:advance})
    if(back) rects.unshift(marker)
    else rects.push(marker)
    extras.forEach((id,i)=>rects.push(h(Rect,{key:id,id,x:60+i*72,y:296+(i%3)*9,
      width:56,height:38,fill:'#ffdc70dd'})))
    return h(Window,{title:'Nuo · 场景增量更新实验',background:'#102e2c'},
      h(SceneView,{width,height,viewBox:[0,0,1000,400],testId:'field'},rects))
  }
  new MutationObserver(()=>{
    const el=document.querySelector('[data-testid=field]')
    if(!el?.dataset.packetKind) return
    const d=el.dataset, n=Number(d.shapeCount), full=44+28*n
    const fmt=n=>Number(n).toLocaleString('en-US')
    button('total').textContent=fmt(n)
    button('bytes').textContent=fmt(d.packetBytes)+' B'
    button('packet').textContent=d.packetKind==='6'?'增量':'完整快照'
    button('draws').textContent=fmt(d.paintedCount)
    button('summary').textContent='第 '+d.revision+' 版 · '+({full:'全量绘制',dirty:'局部重绘',reuse:'复用已有像素'})[d.rasterMode]+
      ' · 同规模完整快照 '+fmt(full)+' B'
  }).observe(button('app'),{subtree:true,attributes:true,attributeFilter:['data-revision','data-raster-mode']})
  globalThis.Nuo.start(Lab,{id:'scene-lab',title:'Nuo 场景实验',width:1000,height:400,minWidth:1,minHeight:1})
}
