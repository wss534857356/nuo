export function business(){
  const {React:R,components:{Window,Text,Stack,Button}}=globalThis.Nuo
  const h=R.createElement
  const now=()=>performance.timeOrigin+performance.now()
  const trace={worker:typeof WorkerGlobalScope!=='undefined',work:0,attempts:0,first:0,last:0,urgent:0}
  function Part({index}) {
    if(index===0) { trace.attempts++; trace.first ||= now() }
    const until=performance.now()+1
    while(performance.now()<until) {} // one small, synchronous work unit
    trace.work++
    if(index===999) trace.last=now()
    return h(Stack,{width:2,height:2,absolute:true,left:3*(index%100),top:180+3*Math.floor(index/100),background:'#097664'})
  }
  const List=R.memo(function List({slow}) {
    return slow ? Array.from({length:1000},(_,index)=>h(Part,{key:index,index})) : null
  })
  function Status({slow,fast}) {
    return h(Stack,{height:60,align:'start'},
      h(Text,{testId:'status',width:200,height:24},slow+'/'+fast),
      h(Text,{testId:'trace',width:550,height:20,top:25,absolute:true,fontSize:10},JSON.stringify(trace)))
  }
  function App(){
    const [slow,setSlow]=R.useState(0),[fast,setFast]=R.useState(0)
    return h(Window,{title:'Nuo · 分时更新'},
      h(Button,{testId:'slow',height:48,onPress:()=>R.startTransition(()=>setSlow(1))},'开始列表'),
      h(Button,{testId:'urgent',height:48,onPress:()=>{trace.urgent=now();setFast(1)}},'立即更新'),
      h(List,{slow}),h(Status,{slow,fast}))
  }
  globalThis.Nuo.start(App,{id:'transition-test',title:'Nuo',api:1,width:600,height:320,minWidth:1,minHeight:1})
}
